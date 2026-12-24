// What "done" could mean for a project, read from the commands it already defines and its CI.
// Lives apart from `commands/init.ts` so the scan (`propose.ts`) and `init` can both use it without an import cycle.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inProjectStyle } from './profile.ts';
import type { Profile } from './profile.ts';
import { suggestCommands } from '../analyze.ts';
import type { CheckKind } from '../model/events.ts';

export type InitItem = { name: string; run: string; check?: CheckKind; off?: true };

const MARKER_DEFAULTS: [string, string][] = [
  ['go.mod', 'go test ./...'],
  ['Cargo.toml', 'cargo test'],
  ['pytest.ini', 'pytest'],
  ['pyproject.toml', 'pytest'],
];

function shortestEndingWith(profile: Profile, names: string[]): string | undefined {
  return profile.defined
    .filter((k) => names.includes(k.split(' ').pop()!) && inProjectStyle(profile, k))
    .sort((a, b) => a.length - b.length)[0];
}

/** Scripts named like checks. They are only required when CI runs them. */
const EXTRA_CHECK = /^(verify|validate|smoke|e2e|ci|coverage|check|test:[\w:-]+|check:[\w:-]+|verify:[\w:-]+)$/;

/** Does the project's CI run this command (or this command with more arguments)? */
function ciRuns(profile: Profile, cmd: string): boolean {
  return profile.ciRuns.some((c) => c === cmd || c.startsWith(cmd + ' '));
}

export function proposeChecklist(root: string, profile: Profile): InitItem[] {
  const items: InitItem[] = [];
  const s = suggestCommands(profile);
  const wanted = profile.ciChecks.size ? profile.ciChecks : profile.localChecks;
  let test = s.test;
  if (!test && wanted.has('test')) {
    test = MARKER_DEFAULTS.find(([f]) => existsSync(join(root, f)) && (f !== 'pyproject.toml' || /\[tool\.pytest/.test(readFileSync(join(root, f), 'utf8'))))?.[1];
  }
  if (test) items.push({ name: 'tests', run: test, check: 'test' });
  if (s.typecheck) items.push({ name: 'typecheck', run: s.typecheck, check: 'typecheck', ...(wanted.has('typecheck') ? {} : { off: true as const }) });
  // What CI runs is what "done" means here: a lint or build step that CI runs is required, one it
  // does not run is listed but off.
  const lint = shortestEndingWith(profile, ['lint']);
  if (lint) items.push({ name: 'lint', run: lint, ...(ciRuns(profile, lint) ? {} : { off: true as const }) });
  const build = shortestEndingWith(profile, ['build']);
  if (build) items.push({ name: 'build', run: build, ...(ciRuns(profile, build) ? {} : { off: true as const }) });
  // Other check-like scripts the project defines (verify, check:migrations, test:coverage, smoke ...).
  const have = new Set(items.map((i) => i.run));
  for (const key of profile.defined) {
    const last = key.split(' ').pop()!;
    if (have.has(key) || !inProjectStyle(profile, key) || !EXTRA_CHECK.test(last)) continue;
    items.push({ name: last, run: key, ...(ciRuns(profile, key) ? {} : { off: true as const }) });
    have.add(key);
  }
  return items;
}
