// Project profile: learn what a codebase's own commands do, by reading (never running) its files.
// Nothing about any particular project is hard-coded: scripts, task runners and CI teach us.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckKind } from '../model/events.ts';
import { classifyCommand, commandSegments, isMasked, normalizeCommand, tokens } from '../runs/classify.ts';
import type { CommandInfo } from '../runs/classify.ts';

export type Profile = {
  root: string;
  /** normalized command → check kinds it covers (only non-empty entries) */
  commands: Map<string, CheckKind[]>;
  /** check kinds the project's CI runs: the project's own idea of "verified" */
  ciChecks: Set<CheckKind>;
  /** every command step the project's CI runs, normalized: lets `init` see that CI also runs lint, build and the like */
  ciRuns: string[];
  /** check kinds implied by project markers (go.mod, Cargo.toml, pytest config, test scripts) */
  localChecks: Set<CheckKind>;
  /** files that taught us something, relative to root */
  sources: string[];
  /** every command the project defines (normalized), whatever it does: used by `agenticdone init` */
  defined: string[];
  /** the package manager this project uses, from its lockfile or packageManager field */
  packageManager: PackageManager;
};

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';
const PMS: PackageManager[] = ['npm', 'pnpm', 'yarn', 'bun'];

function detectPackageManager(root: string, pkg: Record<string, unknown> | null): PackageManager {
  const field = typeof pkg?.packageManager === 'string' ? pkg.packageManager.split('@')[0] : '';
  if (PMS.includes(field as PackageManager)) return field as PackageManager;
  if (existsSync(join(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(root, 'bun.lockb')) || existsSync(join(root, 'bun.lock'))) return 'bun';
  return 'npm';
}

/** Commands written the way this project would run them (no `pnpm x` suggestions in an npm project). */
export function inProjectStyle(profile: Profile, cmd: string): boolean {
  const first = cmd.split(' ')[0] as PackageManager;
  return !PMS.includes(first) || first === profile.packageManager;
}

const ORDER: CheckKind[] = ['test', 'typecheck'];
const sortKinds = (s: Set<CheckKind>) => ORDER.filter((k) => s.has(k));
const MAX_DEPTH = 5;

function read(root: string, rel: string): string | null {
  try {
    const p = join(root, rel);
    return statSync(p).isFile() ? readFileSync(p, 'utf8') : null;
  } catch {
    return null;
  }
}

function json(text: string | null): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text);
    return typeof v === 'object' && v && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** Expand simple workspace globs: "packages/*" or "apps/web". */
function expandWorkspaces(root: string, patterns: string[]): string[] {
  const out: string[] = [];
  for (const pat of patterns) {
    const clean = pat.replace(/^\.\//, '').replace(/\/$/, '');
    if (clean.endsWith('/*') || clean.endsWith('/**')) {
      const dir = clean.replace(/\/\*\*?$/, '');
      try {
        for (const d of readdirSync(join(root, dir), { withFileTypes: true })) if (d.isDirectory()) out.push(`${dir}/${d.name}`);
      } catch {
        /* missing directory: ignore */
      }
    } else if (!clean.includes('*')) {
      out.push(clean);
    }
  }
  return out;
}

type Defs = Map<string, string[]>; // normalized command → bodies (commands it runs)

function define(defs: Defs, key: string, body: string) {
  const k = normalizeCommand(key);
  defs.set(k, [...(defs.get(k) ?? []), body]);
}

function addPackageScripts(defs: Defs, pkg: Record<string, unknown>) {
  const scripts = pkg.scripts;
  if (!scripts || typeof scripts !== 'object') return false;
  let any = false;
  for (const [name, body] of Object.entries(scripts as Record<string, unknown>)) {
    if (typeof body !== 'string') continue;
    any = true;
    for (const form of [`npm run ${name}`, `pnpm ${name}`, `yarn ${name}`, `bun run ${name}`]) define(defs, form, body);
  }
  return any;
}

function addMakefile(defs: Defs, text: string, tool: 'make' | 'just') {
  const lines = text.split('\n');
  let current: string | null = null;
  const indent = tool === 'make' ? /^\t/ : /^( {2,}|\t)/;
  for (const line of lines) {
    const target = tool === 'make' ? /^([A-Za-z0-9_.\-/]+)\s*:(?!=)\s*([^#]*)$/.exec(line) : /^@?([A-Za-z0-9_-]+)(?:\s+[^:]*)?:\s*([^#=]*)$/.exec(line);
    if (target && !line.startsWith('.')) {
      current = target[1]!;
      define(defs, `${tool} ${current}`, '');
      for (const dep of (target[2] ?? '').trim().split(/\s+/).filter(Boolean)) define(defs, `${tool} ${current}`, `${tool} ${dep}`);
      continue;
    }
    if (current && indent.test(line) && line.trim()) {
      const recipe = line.trim().replace(/^[@-]+/, '').replace(/\$[({]MAKE[)}]/g, 'make');
      define(defs, `${tool} ${current}`, recipe);
    } else if (line.trim() && !indent.test(line)) {
      current = null;
    }
  }
}

function addTaskfile(defs: Defs, text: string) {
  let inTasks = false;
  let current: string | null = null;
  for (const line of text.split('\n')) {
    if (/^tasks:\s*$/.test(line)) {
      inTasks = true;
      continue;
    }
    if (!inTasks) continue;
    const task = /^ {2}([A-Za-z0-9_:-]+):\s*$/.exec(line);
    if (task) {
      current = task[1]!;
      continue;
    }
    const cmd = /^\s+-\s+(?:cmd:\s*)?(.+)$/.exec(line);
    if (current && cmd) {
      const value = cmd[1]!.replace(/^["']|["']$/g, '');
      const sub = /^task:\s*(\S+)/.exec(value);
      define(defs, `task ${current}`, sub ? `task ${sub[1]}` : value);
    } else if (/^\S/.test(line)) {
      inTasks = false;
    }
  }
}

/** Minimal TOML reading for task tables: `name = "cmd"`, `name = { cmd = "..." }`, `name = ["a", "b"]`. */
function addPyproject(defs: Defs, text: string): boolean {
  let section = '';
  let any = false;
  for (const line of text.split('\n')) {
    const sec = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (sec) {
      section = sec[1]!.trim();
      continue;
    }
    const kv = /^\s*([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const [, name, value] = kv as unknown as [string, string, string];
    const cmds = [...value.matchAll(/(?:cmd|shell)\s*=\s*"([^"]+)"|^"([^"]+)"|"([^"]+)"/g)].map((m) => m[1] ?? m[2] ?? m[3]!).filter(Boolean);
    if (!cmds.length) continue;
    let prefixes: string[] = [];
    if (section === 'tool.poe.tasks') prefixes = [`poe ${name}`];
    else if (section === 'tool.pdm.scripts') prefixes = [`pdm run ${name}`];
    else if (/^tool\.hatch\.envs\.([^.]+)\.scripts$/.test(section)) {
      const env = /^tool\.hatch\.envs\.([^.]+)\.scripts$/.exec(section)![1]!;
      prefixes = env === 'default' ? [`hatch run ${name}`] : [`hatch run ${env}:${name}`];
    } else continue;
    any = true;
    for (const p of prefixes) for (const c of cmds) define(defs, p, c);
  }
  return any;
}

/**
 * Commands run by CI: `run:` values (single or block) in GitHub workflows, `script:` lists in GitLab,
 * and CircleCI's `run:` maps (`name:` + `command:`).
 */
export function ciCommands(text: string): string[] {
  const out: string[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:-\s+)?(run|script):\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const baseIndent = m[1]!.length;
    const value = m[3]!.trim();
    if (value && !/^[|>][-+]?$/.test(value)) {
      if (!value.startsWith('[')) out.push(value.replace(/^["']|["']$/g, ''));
      continue;
    }
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j]!;
      if (!l.trim()) continue;
      const ind = l.length - l.trimStart().length;
      if (ind <= baseIndent) break;
      i = j;
      let cmd = l.trim().replace(/^-\s+/, '');
      if (/^(name|working_directory|when|no_output_timeout|shell|background|environment|no_output):/.test(cmd)) continue;
      cmd = cmd.replace(/^command:\s*/, '');
      if (/^[|>][-+]?$/.test(cmd)) continue;
      out.push(cmd.replace(/^["']|["']$/g, ''));
    }
  }
  return out.filter((c) => c && !c.startsWith('#'));
}

function listFiles(root: string, dir: string, re: RegExp): string[] {
  try {
    return readdirSync(join(root, dir))
      .filter((f) => re.test(f))
      .map((f) => `${dir}/${f}`);
  } catch {
    return [];
  }
}

export function buildProfile(root: string): Profile {
  const profile: Profile = { root, commands: new Map(), ciChecks: new Set(), ciRuns: [], localChecks: new Set(), sources: [], defined: [], packageManager: 'npm' };
  if (!existsSync(root)) return profile;
  const defs: Defs = new Map();

  const pkg = json(read(root, 'package.json'));
  profile.packageManager = detectPackageManager(root, pkg);
  if (pkg && addPackageScripts(defs, pkg)) profile.sources.push('package.json');
  const ws = pkg?.workspaces;
  const wsPatterns = Array.isArray(ws) ? ws : ws && typeof ws === 'object' && Array.isArray((ws as { packages?: unknown }).packages) ? (ws as { packages: unknown[] }).packages : [];
  const pnpmWs = read(root, 'pnpm-workspace.yaml');
  if (pnpmWs) wsPatterns.push(...[...pnpmWs.matchAll(/^\s*-\s*["']?([^"'\n]+)["']?\s*$/gm)].map((m) => m[1]!));
  for (const dir of expandWorkspaces(root, wsPatterns.filter((p): p is string => typeof p === 'string'))) {
    const sub = json(read(root, `${dir}/package.json`));
    if (sub && addPackageScripts(defs, sub)) profile.sources.push(`${dir}/package.json`);
  }
  for (const [file, tool] of [['Makefile', 'make'], ['makefile', 'make'], ['GNUmakefile', 'make'], ['justfile', 'just'], ['Justfile', 'just']] as const) {
    const text = read(root, file);
    if (text) {
      addMakefile(defs, text, tool);
      profile.sources.push(file);
    }
  }
  for (const file of ['Taskfile.yml', 'Taskfile.yaml']) {
    const text = read(root, file);
    if (text) {
      addTaskfile(defs, text);
      profile.sources.push(file);
    }
  }
  const pyproject = read(root, 'pyproject.toml');
  if (pyproject && addPyproject(defs, pyproject)) profile.sources.push('pyproject.toml');
  if (read(root, 'tox.ini') || /\[tool\.tox\]/.test(pyproject ?? '')) define(defs, 'tox', 'pytest');
  if (read(root, 'noxfile.py')) define(defs, 'nox', 'pytest');

  // Resolve every definition to the check kinds it covers.
  const memo = new Map<string, Set<CheckKind>>();
  const lookup = (cmd: string): string | undefined => {
    const t = normalizeCommand(cmd).split(' ');
    const dash = t.indexOf('--');
    const base = dash >= 0 ? t.slice(0, dash) : t;
    for (let n = base.length; n >= 1; n--) {
      const k = base.slice(0, n).join(' ');
      if (defs.has(k)) return k;
    }
    return undefined;
  };
  const resolve = (key: string, depth: number, seen: Set<string>): Set<CheckKind> => {
    if (memo.has(key)) return memo.get(key)!;
    const out = new Set<CheckKind>();
    if (depth > MAX_DEPTH || seen.has(key)) return out;
    seen.add(key);
    for (const body of defs.get(key) ?? []) {
      for (const seg of commandSegments(body)) {
        const t = tokens(seg);
        // npm-run-all / run-s / run-p list script names
        if (['run-s', 'run-p', 'npm-run-all'].includes(t[0] ?? '')) {
          for (const name of t.slice(1).filter((x) => !x.startsWith('-'))) {
            const k = lookup(`npm run ${name}`);
            if (k) resolve(k, depth + 1, seen).forEach((c) => out.add(c));
          }
          continue;
        }
        const k = lookup(seg);
        const viaDef = k && k !== key ? resolve(k, depth + 1, seen) : new Set<CheckKind>();
        if (viaDef.size) viaDef.forEach((c) => out.add(c));
        else {
          const c = classifyCommand(seg).check;
          if (c) out.add(c);
        }
      }
    }
    seen.delete(key);
    if (depth === 0) memo.set(key, out);
    return out;
  };
  profile.defined = [...defs.keys()];
  for (const key of defs.keys()) {
    const kinds = resolve(key, 0, new Set());
    if (kinds.size) profile.commands.set(key, sortKinds(kinds));
  }

  // CI: what the project itself runs to call a change verified.
  const ciFiles = [
    ...listFiles(root, '.github/workflows', /\.ya?ml$/),
    ...(read(root, '.gitlab-ci.yml') ? ['.gitlab-ci.yml'] : []),
    ...(read(root, '.circleci/config.yml') ? ['.circleci/config.yml'] : []),
  ];
  const classify = profileClassifier(profile);
  for (const file of ciFiles) {
    const text = read(root, file);
    if (!text) continue;
    let learned = false;
    for (const cmd of ciCommands(text)) {
      for (const seg of commandSegments(cmd)) profile.ciRuns.push(normalizeCommand(seg));
      const info = classify(cmd);
      for (const k of info.checks ?? (info.check ? [info.check] : [])) {
        profile.ciChecks.add(k);
        learned = true;
      }
    }
    if (learned || profile.ciRuns.length) profile.sources.push(file);
  }

  // Local markers: the project clearly has tests or a typecheck even without CI.
  for (const kinds of profile.commands.values()) kinds.forEach((k) => profile.localChecks.add(k));
  if (read(root, 'go.mod') || read(root, 'Cargo.toml') || read(root, 'pytest.ini') || /\[tool\.pytest/.test(pyproject ?? '') || /\[tool:pytest\]/.test(read(root, 'setup.cfg') ?? '')) {
    profile.localChecks.add('test');
  }
  return profile;
}

/** A classifier that asks the project first, then falls back to built-in knowledge of common tools. */
export function profileClassifier(profile: Profile): (cmd: string) => CommandInfo {
  return (cmd: string) => {
    const main = commandSegments(cmd)[0] ?? cmd;
    const t = normalizeCommand(main).split(' ');
    const dash = t.indexOf('--');
    const base = dash >= 0 ? t.slice(0, dash) : t;
    for (let n = base.length; n >= 2 || (n === 1 && base.length === 1); n--) {
      const kinds = profile.commands.get(base.slice(0, n).join(' '));
      if (kinds?.length) return { check: kinds[0]!, checks: kinds, masked: isMasked(cmd), narrowed: false, watch: false };
      if (n === 1) break;
    }
    return classifyCommand(cmd);
  };
}
