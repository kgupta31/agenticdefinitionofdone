// `agenticdone init`: write the project's definition of done from what the codebase already runs.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { buildProfile, inProjectStyle } from '../project/profile.ts';
import type { Profile } from '../project/profile.ts';
import { suggestCommands } from '../analyze.ts';
import { CONFIG_FILE } from '../dod/load.ts';
import type { CheckKind } from '../model/events.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';

type InitItem = { name: string; run: string; check?: CheckKind; off?: true };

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
  const lint = shortestEndingWith(profile, ['lint']);
  if (lint) items.push({ name: 'lint', run: lint, off: true });
  const build = shortestEndingWith(profile, ['build']);
  if (build) items.push({ name: 'build', run: build, off: true });
  return items;
}

export function runInit(io: IO, flags: { write?: boolean; dir?: string }): number {
  const root = resolve(io.cwd, flags.dir ?? '.');
  const profile = buildProfile(root);
  const items = proposeChecklist(root, profile);
  const target = join(root, CONFIG_FILE);
  const text = JSON.stringify({ done: items }, null, 2) + '\n';

  const out: string[] = [`agenticdone init · project: ${basename(root)}`, ''];
  if (!items.length) {
    out.push(
      `I could not find how this project runs its tests or typecheck.`,
      `Looked at: package.json scripts, Makefile, justfile, Taskfile, pyproject.toml, tox/nox, CI workflows.`,
      '',
      `Write ${CONFIG_FILE} yourself, for example:`,
      '',
      JSON.stringify({ done: [{ name: 'tests', run: 'npm test' }] }, null, 2),
      '',
    );
    io.stdout(out.join('\n'));
    return EXIT.ok;
  }
  out.push(`This is what "done" means here, learned from: ${profile.sources.join(', ') || 'project files'}`);
  out.push('');
  const w = Math.max(...items.map((i) => i.run.length));
  for (const i of items) out.push(`  ${i.name.padEnd(10)} ${i.run.padEnd(w)}   ${i.off ? 'off (turn on by removing "off": true)' : 'required'}`);
  out.push('');
  if (!flags.write) {
    out.push(`Nothing written yet. To save this as ${CONFIG_FILE}:  agenticdone init --write`);
    out.push(`You can edit the file afterwards: it is plain JSON.`);
  } else if (existsSync(target)) {
    out.push(`${CONFIG_FILE} already exists, so I left it alone. Edit it, or delete it and run this again.`);
    io.stdout(out.join('\n') + '\n');
    return EXIT.failed;
  } else {
    writeFileSync(target, text);
    out.push(`Wrote ${CONFIG_FILE}. Commit it so your whole team shares one definition of done.`);
  }
  io.stdout(out.join('\n') + '\n');
  return EXIT.ok;
}
