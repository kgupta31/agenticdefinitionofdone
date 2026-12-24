// The scan behind first run and `agenticdone init`: what "done" could mean here, with a reason for each
// proposal. Reads files, never runs anything, never follows symlinks, and stops after a fixed number of
// directory entries so a huge repo cannot slow the first run. Four layers; see the design spec, Section 2.

import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ChecklistItem } from '../model/events.ts';
import type { Profile } from './profile.ts';
import { proposeChecklist } from './checks.ts';
import { isTestFile } from '../changes/testfiles.ts';

export type ProposedItem = ChecklistItem & { off?: true };
export type Proposal = { items: ProposedItem[]; reasons: Record<string, string>; gaps: string[] };

const SOURCE_DIRS = ['src', 'lib', 'app', 'pkg', 'internal'];
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', 'target', '__pycache__']);
/** Names that are build output, tooling or a naming coincidence, never "the folder this check is about". */
const NOT_A_SUBJECT = new Set([...SKIP, 'test', 'tests', 'coverage', 'dist', 'build', 'out', 'lib', 'app', 'src', 'node_modules', 'target', 'e2e', 'spec', 'specs', 'docs']);
const MAX_DEPTH = 4;
/** Directory entries the test-file walk may look at, in total. */
export const MAX_ENTRIES = 5000;
/** Words a check script may use for a folder that is named differently. */
const ALIASES: Record<string, string[]> = { migrations: ['db', 'migrations', 'prisma', 'drizzle', 'db/migrations'], migrate: ['db', 'migrations'], schema: ['db', 'prisma'] };

/** A real directory. A symlink (even to a directory) is not one: links are never followed. */
const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};

/** Is there at least one test file within a few folders of the root? Bounded, link-free, never throws. */
function hasTestFiles(root: string): boolean {
  let budget = MAX_ENTRIES;
  const walk = (rel: string, depth: number): boolean => {
    if (depth > MAX_DEPTH || budget <= 0) return false;
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return false;
    }
    for (const e of entries) {
      if (--budget < 0) return false;
      if (SKIP.has(e.name) || e.isSymbolicLink()) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (isTestFile(`${r}/x`) || walk(r, depth + 1)) return true;
      } else if (isTestFile(r)) return true;
    }
    return false;
  };
  return walk('', 0);
}

/** The folder a check script is about, only if exactly one candidate exists: `check:billing` -> `src/billing`. */
function folderFor(root: string, key: string): string | undefined {
  const m = /(?:check|test|verify|validate):([\w-]+)$/.exec(key);
  if (!m) return undefined;
  const word = m[1]!;
  if (NOT_A_SUBJECT.has(word)) return undefined;
  const singular = word.replace(/s$/, '');
  const candidates = [...(ALIASES[word] ?? []), word, singular, `${word}s`, ...['src', 'app', 'lib', 'packages'].flatMap((d) => [`${d}/${word}`, `${d}/${singular}`])];
  const found = [...new Set(candidates)].filter((c) => isDir(join(root, c)));
  const only = found.length === 1 ? found[0]! : undefined;
  return only && !NOT_A_SUBJECT.has(only.split('/').pop()!) ? only : undefined;
}

export function proposeAll(root: string, profile: Profile): Proposal {
  const reasons: Record<string, string> = {};
  const items: ProposedItem[] = proposeChecklist(root, profile).map((i) => ({ ...i, source: 'scan' as const }));
  const ciHas = (run: string) => profile.ciRuns.some((c) => c === run || c.startsWith(run + ' '));

  // Layer 1: checks that exist.
  for (const i of items) {
    reasons[i.name] = i.off ? 'found in your project, but your CI does not run it' : i.run && ciHas(i.run) ? 'your CI runs this' : 'found in your project files';
  }

  // Layer 3: tie a check script to its folder when one clearly exists.
  for (const i of items) {
    const dir = i.run ? folderFor(root, i.run) : undefined;
    if (dir) {
      i.when = { changed: [`${dir}/**`] };
      reasons[i.name] = `${reasons[i.name]}; only needed when ${dir}/ changes`;
    }
  }

  // Layer 2: code should not change without a test touching it. Suggested, so off until chosen.
  const dirs = SOURCE_DIRS.filter((d) => isDir(join(root, d)));
  if (dirs.length && hasTestFiles(root)) {
    items.push({ name: 'tests accompany code', also: 'test-file-changed', when: { changed: dirs.map((d) => `${d}/**`) }, off: true, source: 'scan' });
    reasons['tests accompany code'] = `found ${dirs.join(', ')} and test files`;
  }

  // Layer 4: gaps, as advice only.
  const gaps: string[] = [];
  const has = (n: string) => items.some((i) => i.name === n);
  if (existsSync(join(root, 'tsconfig.json')) && !has('typecheck')) gaps.push('no typecheck script (found tsconfig.json)');
  if (existsSync(join(root, 'package.json')) && !has('lint')) gaps.push('no lint script');
  if (dirs.length && !has('tests')) gaps.push('no test command found for your code');
  return { items, reasons, gaps };
}
