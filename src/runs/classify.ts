// Decide whether a shell command is a test or typecheck run, and read a run's outcome from output.

import type { CheckKind, Outcome } from '../model/events.ts';

export type CommandInfo = {
  check: CheckKind | null;
  /** All check kinds the command covers, when it covers more than one (a project's "check" script). */
  checks?: CheckKind[];
  /** The command's own exit status is hidden (piped, `|| true`, `; next`). */
  masked: boolean;
  /** Only part of the suite ran (file/pattern arguments). */
  narrowed: boolean;
  /** Explicit watch mode: never finishes, so the outcome is unknowable. */
  watch: boolean;
};

const NONE: CommandInfo = { check: null, masked: false, narrowed: false, watch: false };

type RawSegment = { text: string; sepAfter: string | null };
type Segment = RawSegment & {
  /** `pipefail` is on for the separator after this segment, so a pipe there keeps a failure visible. */
  pipefail: boolean;
  /** The last segment of each `bash -c` script this one sits in: what follows the script can hide it too. */
  shellEnds: Segment[];
};

/** Drop heredoc bodies: text written into a file is never a command that ran. */
export function stripHeredocs(cmd: string): string {
  return cmd.replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g, (m) => m.split('\n')[0]!);
}

const unwrap = (t: string) => t.replace(/^[({]\s*/, '').replace(/\s*[)}]$/, '').trim();

/** Split on shell separators outside quotes. Good enough for classification, not a shell parser. */
function splitRaw(raw: string): RawSegment[] {
  const cmd = stripHeredocs(raw);
  const out: RawSegment[] = [];
  let cur = '';
  let quote: string | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (quote) {
      if (c === quote) quote = null;
      cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      cur += c;
      continue;
    }
    const two = cmd.slice(i, i + 2);
    let sep: string | null = null;
    if (two === '&&' || two === '||') sep = two;
    else if (c === ';' || c === '\n') sep = ';';
    else if (c === '|' ) sep = '|';
    else if (c === '&' && cmd[i - 1] !== '>' && cmd[i + 1] !== '>') sep = '&';
    if (sep) {
      out.push({ text: cur.trim(), sepAfter: sep });
      cur = '';
      if (sep.length === 2) i++;
      continue;
    }
    cur += c;
  }
  out.push({ text: cur.trim(), sepAfter: null });
  return out.filter((s, idx, arr) => unwrap(s.text) !== '' || /[()]/.test(s.text) || idx === arr.length - 1);
}

/** Whether a `set` command turns pipefail on (true) or off (false); null when it does neither. */
function setsPipefail(t: string[]): boolean | null {
  if (t[0] !== 'set') return null;
  let on: boolean | null = null;
  for (let i = 1; i < t.length && t[i] !== '--'; i++) {
    const flag = /^([-+])[A-Za-z]*o$/.exec(t[i]!);
    if (flag && t[i + 1] === 'pipefail') on = flag[1] === '-';
  }
  return on;
}

/** The script of `bash -c "..."` and whether its flags turn pipefail on; null for anything else. */
function shellScript(text: string): { script: string; pipefail: boolean } | null {
  const t = stripPrefixes(tokenize(text));
  if (!/^(?:\S*\/)?(?:bash|sh|zsh)$/.test(t[0] ?? '') || text.includes('\\"')) return null; // escaped quotes: don't guess
  let runsString = false;
  let pipefail = false;
  let i = 1;
  for (; /^[-+]./.test(t[i] ?? ''); i++) {
    const flag = t[i]!;
    if (/^-[A-Za-z]*c/.test(flag)) runsString = true;
    if (/^[-+][A-Za-z]*o$/.test(flag) && t[++i] === 'pipefail') pipefail = flag.startsWith('-');
  }
  return runsString && t[i] ? { script: t[i]!, pipefail } : null;
}

/**
 * The commands in the order they run, with `bash -c` scripts opened up, and for each one whether
 * `pipefail` is in force. A `set` inside `( )` or inside a pipe ends with that subshell.
 */
function splitSegments(cmd: string, pipefail = false): Segment[] {
  const raw = splitRaw(cmd);
  const out: Segment[] = [];
  const outer: boolean[] = [];
  let on = pipefail;
  raw.forEach((r, i) => {
    const bare = r.text.replace(/(['"])[\s\S]*?\1/g, '');
    let depth = bare.split('(').length - bare.split(')').length;
    for (let d = depth; d > 0; d--) outer.push(on);
    const text = unwrap(r.text);
    const alone = r.text.startsWith('(') && r.text.endsWith(')'); // `(set -o pipefail)`
    const subshell = alone || r.sepAfter === '|' || r.sepAfter === '&' || raw[i - 1]?.sepAfter === '|';
    if (!subshell && raw[i - 1]?.sepAfter !== '||') on = setsPipefail(tokenize(text)) ?? on;
    for (; depth < 0; depth++) on = outer.pop() ?? on;

    const shell = shellScript(text);
    const inner = shell ? splitSegments(shell.script, shell.pipefail).filter((s) => s.text) : [];
    const last = inner.at(-1);
    if (last) {
      last.sepAfter = r.sepAfter;
      last.pipefail = on;
      for (const s of inner) s.shellEnds.push(last);
      out.push(...inner);
    } else if (text || r.sepAfter === null) out.push({ text, sepAfter: r.sepAfter, pipefail: on, shellEnds: [] });
  });
  return out;
}

/**
 * Whether something after segment `i` hides its exit status: a pipe without `pipefail`, or, at the
 * end of its `&&` chain, `||`, `&` or another command after `;`. `&&` itself keeps it, because the
 * chain stops on failure; for the same reason a pipe later in the chain cannot hide it.
 */
function hidesStatus(segments: Segment[], i: number): boolean {
  let j = i;
  while (segments[j]!.sepAfter === '|' && segments[j]!.pipefail) j++;
  if (segments[j]!.sepAfter === '|') return true;
  while (segments[j]!.sepAfter === '&&' || segments[j]!.sepAfter === '|') j++;
  const sep = segments[j]!.sepAfter;
  const next = segments[j + 1];
  return sep === '||' || sep === '&' || (sep === ';' && !!next && next.text !== '');
}

const isHidden = (segments: Segment[], i: number) => hidesStatus(segments, i) || segments[i]!.shellEnds.some((end) => hidesStatus(segments, segments.indexOf(end)));

function tokenize(s: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) tokens.push(m[1] ?? m[2] ?? m[3]!);
  return tokens;
}

const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Drop env assignments and runner prefixes (`npx`, `uv run`, `time`, ...). */
function stripPrefixes(tokens: string[]): string[] {
  let t = [...tokens];
  for (;;) {
    if (t.length && ENV_ASSIGN.test(t[0]!)) t = t.slice(1);
    else if (['npx', 'bunx', 'time', 'command', 'env', 'do', 'then', 'else', 'elif', '!', '{', '('].includes(t[0] ?? '')) t = t.slice(1);
    else if ((t[0] === 'uv' || t[0] === 'poetry' || t[0] === 'pipenv' || t[0] === 'hatch' || t[0] === 'pdm') && t[1] === 'run') t = t.slice(2);
    else if (t[0] === 'bundle' && t[1] === 'exec') t = t.slice(2);
    else if (t[0] === 'pnpm' && (t[1] === 'exec' || t[1] === 'dlx')) t = t.slice(2);
    else if (t[0] === 'yarn' && (t[1] === 'exec' || t[1] === 'dlx')) t = t.slice(2);
    else return t;
  }
}

function positionals(args: string[], valueFlags: string[] = []): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') continue;
    if (a.startsWith('-')) {
      if (valueFlags.includes(a)) i++;
      continue;
    }
    out.push(a);
  }
  return out;
}

const hasAny = (args: string[], flags: string[]) => args.some((a) => flags.some((f) => a === f || a.startsWith(f + '=')));

function classifyTokens(t: string[]): Omit<CommandInfo, 'masked'> | null {
  const [head, ...rest] = t;
  if (!head) return null;
  const base = head.split('/').pop()!;
  const pm = ['npm', 'pnpm', 'yarn', 'bun'];

  if (pm.includes(base)) {
    let args = rest;
    if (args[0] === 'run' || args[0] === 'run-script') args = args.slice(1);
    const script = args[0] ?? '';
    const after = args.slice(1);
    const dashIdx = after.indexOf('--');
    const passed = dashIdx >= 0 ? after.slice(dashIdx + 1) : base === 'npm' ? [] : after;
    if (script === 'test' || script === 't' || /^test[:-]/.test(script)) {
      return { check: 'test', narrowed: positionals(passed).length > 0, watch: hasAny(passed, ['--watch', '-w']) };
    }
    if (/^(typecheck|type-check|types|check-types|tsc)$/.test(script)) return { check: 'typecheck', narrowed: false, watch: false };
    return null;
  }
  if (base === 'pytest' || base === 'py.test') {
    return { check: 'test', narrowed: positionals(rest, ['-k', '-m', '-p', '-c', '--rootdir']).length > 0 || hasAny(rest, ['-k']), watch: false };
  }
  if (/^python(3(\.\d+)?)?$/.test(base) && rest[0] === '-m') {
    const mod = rest[1];
    if (mod === 'pytest') return classifyTokens(['pytest', ...rest.slice(2)]);
    if (mod === 'unittest') return { check: 'test', narrowed: positionals(rest.slice(2)).length > 0, watch: false };
    if (mod === 'mypy') return { check: 'typecheck', narrowed: false, watch: false };
    return null;
  }
  if (base === 'go' && rest[0] === 'test') {
    const pos = positionals(rest.slice(1), ['-run', '-count', '-timeout', '-tags']);
    return { check: 'test', narrowed: hasAny(rest, ['-run']) || pos.some((p) => p !== './...'), watch: false };
  }
  if (base === 'cargo' && (rest[0] === 'test' || rest[0] === 'nextest')) {
    const args = rest[0] === 'nextest' ? rest.slice(2) : rest.slice(1);
    const dash = args.indexOf('--');
    return { check: 'test', narrowed: positionals(dash >= 0 ? args.slice(0, dash) : args, ['-p', '--package', '--features']).length > 0, watch: false };
  }
  if (base === 'make' && rest[0] === 'test') return { check: 'test', narrowed: false, watch: false };
  if ((base === 'mvn' || base === 'gradle' || base === 'gradlew') && rest.includes('test')) return { check: 'test', narrowed: false, watch: false };
  if (base === 'rspec' || base === 'mocha' || base === 'ava') {
    return { check: 'test', narrowed: positionals(rest).length > 0, watch: hasAny(rest, ['--watch', '-w']) };
  }
  if (base === 'jest') {
    return { check: 'test', narrowed: positionals(rest, ['--config', '-c']).length > 0 || hasAny(rest, ['-t', '--testNamePattern']), watch: hasAny(rest, ['--watch', '--watchAll']) };
  }
  if (base === 'vitest') {
    const sub = rest[0];
    const args = sub === 'run' || sub === 'watch' || sub === 'dev' ? rest.slice(1) : rest;
    return { check: 'test', narrowed: positionals(args, ['--config', '--project']).length > 0 || hasAny(args, ['-t', '--testNamePattern']), watch: sub === 'watch' || sub === 'dev' || hasAny(args, ['--watch', '-w']) };
  }
  if (base === 'node' && rest.includes('--test')) {
    return { check: 'test', narrowed: positionals(rest, ['--import', '--require', '-r', '--test-reporter']).length > 0 || hasAny(rest, ['--test-name-pattern']), watch: hasAny(rest, ['--watch']) };
  }
  if (base === 'tox' || base === 'nox') return { check: 'test', narrowed: hasAny(rest, ['-e', '-s', '--session']), watch: false };
  if (base === 'phpunit' || base === 'pest') return { check: 'test', narrowed: positionals(rest, ['--filter', '-c', '--configuration']).length > 0 || hasAny(rest, ['--filter']), watch: false };
  if ((base === 'dotnet' || base === 'swift' || base === 'mix' || base === 'bun') && rest[0] === 'test') {
    return { check: 'test', narrowed: positionals(rest.slice(1), ['--filter', '--configuration', '-c']).length > 0 || hasAny(rest, ['--filter']), watch: hasAny(rest, ['--watch']) };
  }
  if ((base === 'rake' || base === 'rails') && (rest[0] === 'test' || rest[0] === 'spec')) return { check: 'test', narrowed: rest.length > 1, watch: false };
  if (base === 'ctest') return { check: 'test', narrowed: hasAny(rest, ['-R', '--tests-regex']), watch: false };
  if (base === 'deno' && rest[0] === 'test') return { check: 'test', narrowed: positionals(rest.slice(1)).length > 0, watch: hasAny(rest, ['--watch']) };
  if ((base === 'tsc' || base === 'vue-tsc') && (rest.includes('--noEmit') || rest.includes('-b') || rest.includes('--build'))) {
    return { check: 'typecheck', narrowed: false, watch: hasAny(rest, ['--watch', '-w']) };
  }
  if (base === 'mypy' || base === 'pyright' || base === 'basedpyright') return { check: 'typecheck', narrowed: false, watch: false };
  return null;
}

const PRELUDE = new Set(['cd', 'pushd', 'popd', 'source', '.', 'export', 'set', 'echo', 'printf', 'true', ':', 'sleep', 'clear', 'unset', 'ulimit', 'nvm', 'conda', 'activate']);

export function classifyCommand(cmd: string): CommandInfo {
  const segments = splitSegments(cmd);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const toks = stripPrefixes(tokenize(seg.text));
    if (!toks.length || PRELUDE.has(toks[0]!)) continue;
    const info = classifyTokens(toks);
    if (!info) continue; // a setup step (git, mkdir, ...) before the real command: keep looking
    return { ...info, masked: isHidden(segments, i) };
  }
  return NONE;
}

const MUTATING_GIT = new Set(['stash', 'checkout', 'restore', 'reset', 'apply', 'switch', 'revert', 'cherry-pick']);

/**
 * Files changed again after a check ran, in the same command (`cp` back, `git stash pop`, `sed -i`).
 * Agents do this on purpose to prove a test catches a deliberate break, so the output can't be
 * pinned to the code as it stands, and a failure in it is not a contradiction. Changing files
 * *before* the run is fine (the run tests the changed code), and so is running checks twice.
 */
export function isMixed(cmd: string): boolean {
  const segments = splitSegments(cmd);
  let ran = false;
  for (let i = 0; i < segments.length; i++) {
    const t = stripPrefixes(tokenize(segments[i]!.text));
    if (!t.length) continue;
    if (classifyTokens(t)) {
      ran = true;
      continue;
    }
    if (ran && mutatesFiles(t, segments[i]!.text, i > 0 && segments[i - 1]!.sepAfter === '|')) return true;
  }
  return false;
}

function mutatesFiles(t: string[], text: string, piped: boolean): boolean {
  const unquoted = text.replace(/(['"])[\s\S]*?\1/g, '');
  // A redirect into a source file is a change; into a log, an output file or a temp folder is not.
  for (const m of unquoted.matchAll(/(?:^|[^0-9&<])>{1,2}\s*([^&\s|;]+)/g)) {
    const target = m[1]!;
    if (!/^(\/dev\/|\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\$TMPDIR|\$\{TMPDIR)/.test(target) && !/\.(log|txt|out|tmp|pid)$/i.test(target)) return true;
  }
  if (piped || PRELUDE.has(t[0]!)) return false; // a filter reading output, or a setup step
  const base = t[0]!.split('/').pop()!;
  const args = t.slice(1).filter((a) => !a.startsWith('-'));
  const scratch = (a: string) => /^(\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\$TMPDIR|\$\{TMPDIR)/.test(a);
  if (base === 'cp' || base === 'mv') return !scratch(args[args.length - 1] ?? '');
  if (['patch', 'truncate'].includes(base)) return true;
  if (base === 'sed' && t.some((x) => x.startsWith('-i'))) return true;
  // Creating a branch (`git checkout -b x`, `git switch -c x`) leaves every file as it was.
  if (base === 'git' && (t[1] === 'checkout' || t[1] === 'switch') && t.slice(2).some((a) => ['-b', '-B', '-c', '-C', '--orphan', '--create'].includes(a))) return false;
  if (base === 'git' && MUTATING_GIT.has(t[1] ?? '')) return true;
  return INTERPRETERS.test(base) && (t[1] === '-' || t[1] === '-c' || t[1] === '-e' || /<</.test(text));
}

const INTERPRETERS = /^(python(3(\.\d+)?)?|node|bun|deno|ruby|php|perl|bash|sh|zsh)$/;
const PM_NOT_RUN = new Set(['install', 'i', 'add', 'remove', 'rm', 'ci', 'dlx', 'exec', 'init', 'create', 'publish', 'link', 'outdated', 'update', 'up', 'why', 'list', 'ls', 'view', 'info', 'config', 'cache', 'audit', 'version', 'login', 'pack']);
const TASK_RUNNERS = new Set(['make', 'just', 'task', 'tox', 'nox', 'poe', 'hatch', 'pdm', 'mise', 'rake', 'gradle', 'gradlew', 'mvn', 'cargo', 'go', 'dotnet', 'swift', 'mix', 'composer', 'bazel', 'nx', 'turbo', 'lerna']);

/**
 * Could this command plausibly run a test suite? Used to decide whether a test summary in the output
 * counts. Inline scripts, file readers and editors never do: their output may merely mention tests.
 */
export function mayRunTests(cmd: string): boolean {
  for (const seg of splitSegments(cmd)) {
    const t = stripPrefixes(tokenize(seg.text));
    if (!t.length || PRELUDE.has(t[0]!)) continue;
    if (classifyTokens(t)) return true;
    const head = t[0]!;
    const base = head.split('/').pop()!;
    if (INTERPRETERS.test(base)) {
      const arg = t[1];
      return !!arg && !arg.startsWith('-') && arg !== '-';
    }
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(base)) return !!t[1] && !PM_NOT_RUN.has(t[1]!);
    if (TASK_RUNNERS.has(base)) return true;
    return head.includes('/') && !head.startsWith('/bin/') && !head.startsWith('/usr/bin/');
  }
  return false;
}

/** True when the main command's exit status is hidden by a pipe, `||`, `;` or `&` after it. */
export function isMasked(cmd: string): boolean {
  const segments = splitSegments(cmd);
  for (let i = 0; i < segments.length; i++) {
    const t = tokenize(segments[i]!.text);
    if (!t.length || PRELUDE.has(t[0]!)) continue;
    return isHidden(segments, i);
  }
  return false;
}

/** The command segments joined by `&&` / `;` (cd/export steps removed), for resolving script bodies. */
export function commandSegments(cmd: string): string[] {
  return splitSegments(cmd)
    .map((s) => s.text)
    .filter((s) => s && !PRELUDE.has(tokenize(s)[0] ?? ''));
}

export function tokens(cmd: string): string[] {
  return stripPrefixes(tokenize(cmd));
}

/** Collapse whitespace, drop `cd x &&` and env prefixes, and unify `npm run test`-style forms. */
export function normalizeCommand(cmd: string): string {
  const segments = splitSegments(cmd);
  const main = segments.find((s) => {
    const t = tokenize(s.text);
    return t.length && !PRELUDE.has(t[0]!);
  });
  const tokens = stripPrefixes(tokenize(main?.text ?? cmd));
  const [head, sub, ...rest] = tokens;
  if (head === 'npm' && (sub === 't' || (sub === 'run' && rest[0] === 'test'))) {
    return ['npm', 'test', ...(sub === 'run' ? rest.slice(1) : rest)].join(' ');
  }
  if ((head === 'pnpm' || head === 'yarn' || head === 'bun') && sub === 'run' && rest.length) {
    return [head, ...rest].join(' ');
  }
  return tokens.join(' ');
}

const FAIL_PATTERNS: RegExp[] = [
  /\bTests?:\s+[^\n]*?\b[1-9]\d* failed/, // jest
  /Test Files\s+[^\n]*?\b[1-9]\d* failed/, // vitest
  /^\s*Tests\s+[^\n]*?\b[1-9]\d* failed[^\n]*\(\d+\)/m, // vitest, without the Test Files line
  /⎯+\s*Failed Tests? \d+\s*⎯+/, // vitest failure banner
  /^=+[^\n]*\b[1-9]\d* (failed|errors?)\b/m, // pytest
  /^FAILED \S+::/m, // pytest
  /^# fail [1-9]\d*/m, // node:test (tap)
  /^ℹ fail [1-9]\d*/m, // node:test (spec)
  /^--- FAIL:|^FAIL\t|^FAIL\s+\S+\s+[\d.]+m?s\s*$/m, // go
  /test result: FAILED/, // cargo
  /^\s*[1-9]\d* failing\b/m, // mocha
  /\b\d+ examples?, [1-9]\d* failures?\b/, // rspec
];

FAIL_PATTERNS.push(
  /^[1-9]\d* failed\b[^\n]* in [\d.]+s/m, // pytest -q
  /^FAILED \((failures|errors)=\d+/m, // unittest
);

const PASS_PATTERNS: RegExp[] = [
  /^\d+ passed\b[^\n]* in [\d.]+s/m, // pytest -q
  /^Ran \d+ tests? in [\d.]+s\s*\n\s*OK\b/m, // unittest
  /\bTests?:\s+\d+ passed/,
  /Test Files\s+\d+ passed/,
  /^\s*Tests\s+\d+ passed[^\n]*\(\d+\)/m, // vitest, when piped through tail
  /^=+[^\n]*\b\d+ passed\b/m,
  /^# fail 0\b/m,
  /^ℹ fail 0\b/m,
  /^ok\s+\S+\s+(\(cached\)|[\d.]+m?s)/m,
  /test result: ok\b/,
  /^\s*\d+ passing\b/m,
  /\b\d+ examples?, 0 failures\b/,
];

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

/**
 * A runner's own summary line is better evidence than an exit flag, so it overrides it. For
 * typecheckers, `tool` lets us read their own result format (tsc prints nothing on success).
 */
export function outcomeFromOutput(raw: string, fallback: Outcome, check?: CheckKind, tool?: string): Outcome {
  const text = raw.replace(ANSI, '');
  if (check === 'typecheck' && tool) {
    if (tool === 'tsc' || tool === 'vue-tsc') return /error TS\d+/.test(text) ? { result: 'fail', source: 'summary' } : text.trim() === '' || /Found 0 errors/.test(text) ? { result: 'pass', source: 'summary' } : fallback;
    if (tool === 'mypy') return /^Success: no issues found/m.test(text) ? { result: 'pass', source: 'summary' } : /^Found [1-9]\d* errors?/m.test(text) ? { result: 'fail', source: 'summary' } : fallback;
    if (tool === 'pyright' || tool === 'basedpyright') return /\b0 errors?\b/.test(text) ? { result: 'pass', source: 'summary' } : /\b[1-9]\d* errors?\b/.test(text) ? { result: 'fail', source: 'summary' } : fallback;
  }
  for (const re of FAIL_PATTERNS) if (re.test(text)) return { result: 'fail', source: 'summary' };
  for (const re of PASS_PATTERNS) if (re.test(text)) return { result: 'pass', source: 'summary' };
  return fallback;
}

/**
 * Some commands print their own exit status on purpose: `npm test; echo "exit: $?"`, or
 * `npm test | tail; echo "exit: ${PIPESTATUS[0]}"`. When that is visible it settles a result the
 * pipe or the `;` would otherwise hide. A bare `$?` after a pipe is the LAST step's status (tail's),
 * so it is trusted only when no pipe lacks `pipefail`, or the command reads PIPESTATUS.
 */
export function printedExit(cmd: string, output: string): Outcome | null {
  const usesPipestatus = /PIPESTATUS/.test(cmd);
  const hasPipe = splitSegments(cmd).some((s) => s.sepAfter === '|' && !s.pipefail);
  if (!usesPipestatus && !(/\$\?/.test(cmd) && !hasPipe)) return null;
  let found: string | undefined;
  for (const m of output.replace(ANSI, '').matchAll(/^[ \t]*(?:exit(?:[ _-]?(?:code|status))?|status|rc|returncode)[ \t]*[:=][ \t]*(\d{1,3})[ \t]*$/gim)) found = m[1];
  if (found === undefined) return null;
  return Number(found) === 0 ? { result: 'pass', source: 'printed' } : { result: 'fail', source: 'printed' };
}

/** The typecheck tool a command runs directly (tsc, mypy, pyright), if any: its output has its own format. */
export function typecheckTool(cmd: string): string | undefined {
  for (const seg of splitSegments(cmd)) {
    const t = stripPrefixes(tokenize(seg.text));
    if (!t.length || PRELUDE.has(t[0]!)) continue;
    const base = t[0]!.split('/').pop()!;
    if (['tsc', 'vue-tsc', 'mypy', 'pyright', 'basedpyright'].includes(base)) return base;
    if (/^python(3(\.\d+)?)?$/.test(base) && t[1] === '-m' && t[2] === 'mypy') return 'mypy';
    if (classifyTokens(t)) return undefined;
  }
  return undefined;
}
