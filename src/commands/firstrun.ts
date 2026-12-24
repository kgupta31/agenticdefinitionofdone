// The offer after the first report: "here is what I would call done; save it?" Skippable, once per project,
// and never in scripts. The report is always printed first, so the first result needs no input.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildProfile } from '../project/profile.ts';
import { proposeAll } from '../project/propose.ts';
import type { Proposal } from '../project/propose.ts';
import { toFileItems } from '../dod/edit.ts';
import { writeDefinition } from '../dod/write.ts';
import { CONFIG_FILE } from '../dod/load.ts';
import { projectRootOf } from '../sessions/live.ts';
import { readState, writeState } from '../state.ts';
import { proposalSections } from './proposal-screen.ts';
import type { IO } from '../cli/io.ts';

type Flags = { json?: boolean; counts?: boolean; 'no-input'?: boolean; project?: string; path?: string };

/** Worked examples written next to the list for "Write my own". The checker ignores `_examples`. */
const EXAMPLES = [
  { name: 'checkout smoke', run: 'npm run smoke:checkout' },
  { name: 'migrations', run: 'npm run check:migrations', when: { changed: ['db/**'] } },
  { name: 'tests accompany code', also: 'test-file-changed', when: { changed: ['src/**'] } },
];

export function renderProposal(p: Proposal): string {
  return [
    '',
    'No definition of done saved for this project yet. Here is what I would use:',
    '',
    ...proposalSections(p, true),
    '  [S] Save   [E] Edit first   [W] Write my own   [N] Not now',
    '',
  ].join('\n');
}

function save(root: string, p: Proposal, withExamples: boolean): void {
  writeDefinition(root, { ...(withExamples ? { _examples: EXAMPLES } : {}), done: toFileItems(p.items) });
}

/** One line from the user, '' for Enter, 'q' for closed input, or null if asking itself failed. */
async function answer(io: IO, question: string): Promise<string | null> {
  try {
    return (await io.ask(question)).trim().toLowerCase();
  } catch {
    return null;
  }
}

function remember(io: IO, root: string, choice: 'saved' | 'later'): void {
  try {
    const state = readState(io.home);
    writeState(io.home, { ...state, firstRun: { ...state.firstRun, [root]: { choice, at: io.now() } } });
  } catch {
    // Not being able to remember must never break the run; we may just ask again next time.
  }
}

export async function maybeFirstRun(io: IO, flags: Flags): Promise<void> {
  if (flags.json || flags.counts || flags.project || flags.path) return;
  const root = projectRootOf(join(io.cwd, '_'));
  if (!root || existsSync(join(root, CONFIG_FILE))) return;
  if (readState(io.home).firstRun?.[root]) return;
  const proposal = proposeAll(root, buildProfile(root));
  if (proposal.items.length === 0) return;
  const interactive = io.isTTY && !flags['no-input'] && !io.env.CI;
  if (!interactive) {
    io.stderr('agenticdone: no definition of done saved for this project. Run: agenticdone init\n');
    return;
  }
  io.stdout(renderProposal(proposal));
  let a = await answer(io, 'Your choice (S, E, W or N)? ');
  // An unknown key gets one more try. Enter, Ctrl-D and N all mean "not now" and are remembered: the offer needs a
  // terminal, so closing it was the user's choice. Only a failure of the question itself is left unremembered.
  if (a !== null && a !== '' && a !== 'q' && !['s', 'e', 'w', 'n'].includes(a)) a = await answer(io, 'Please press S, E, W or N: ');
  const choice = a !== null && ['s', 'e', 'w'].includes(a) ? a : 'n';
  if (choice === 'n') {
    if (a !== null) remember(io, root, 'later');
    io.stdout('Okay. Nothing saved. Run "agenticdone init" whenever you want to.\n');
    return;
  }
  if (existsSync(join(root, CONFIG_FILE))) {
    io.stdout(`${CONFIG_FILE} already exists, so I left it alone.\n`);
    return;
  }
  try {
    save(root, proposal, choice === 'w');
  } catch (e) {
    io.stderr(`agenticdone: could not write ${CONFIG_FILE} (${(e as Error).message}) Nothing was saved. Run "agenticdone init --write" to try again.\n`);
    return;
  }
  remember(io, root, 'saved');
  io.stdout(
    choice === 'w'
      ? `Saved ${CONFIG_FILE} with worked examples under "_examples". Copy one into "done" to use it, and add your own checks with: agenticdone init --add "name" "command"\n`
      : choice === 'e'
        ? `Saved ${CONFIG_FILE}. Open it to edit: it is plain JSON. Commit it so your team shares one definition of done.\n`
        : `Saved ${CONFIG_FILE}. Commit it so your team shares one definition of done. Add your own checks any time: agenticdone init --add "name" "command"\n`,
  );
}
