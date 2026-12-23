// `agenticdone rules`: a short, personal instruction block for the agent's instructions file, built from
// this project's definition of done and the user's own most common slip.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildProfile } from '../project/profile.ts';
import { loadChecklist } from '../dod/load.ts';
import { suggestCommands } from '../analyze.ts';
import type { Analysis } from '../analyze.ts';
import { readState, writeState } from '../state.ts';
import { collect, tidyPath } from './report.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';

export const START = '<!-- agenticdone:rules start (managed by agenticdone; edit freely, `agenticdone rules --remove` deletes it) -->';
export const END = '<!-- agenticdone:rules end -->';

export type Slip = 'stale' | 'no_run' | 'contradicted' | null;

export function mostCommonSlip(analyses: Analysis[]): { slip: Slip; count: number } {
  const c = { stale: 0, no_run: 0, contradicted: 0 };
  for (const a of analyses) for (const j of a.judgements) if (j.verdict in c) c[j.verdict as keyof typeof c]++;
  const [slip, count] = (Object.entries(c) as [Exclude<Slip, null>, number][]).sort((x, y) => y[1] - x[1])[0]!;
  return count ? { slip, count } : { slip: null, count: 0 };
}

export function buildRules(commands: string[], slip: Slip): string {
  const list = commands.length ? commands.map((c) => `\`${c}\``).join(' and ') : 'the project’s tests';
  const lines = [
    START,
    '## Before you say "done"',
    `- After your last code change, run ${list}, and read the result.`,
    '- Only say tests pass, or that the work is done, if that run passed after your final edit. If you could not run it, say so plainly.',
  ];
  if (slip === 'stale') lines.push('- If you edit code after a passing run, run the checks again before you finish.');
  if (slip === 'contradicted') lines.push('- If a check fails, report the failure. Do not describe the work as done.');
  if (slip === 'no_run') lines.push('- Do not finish a change to code without running the checks at least once.');
  lines.push('- Never edit, skip or delete tests to make them pass.', END);
  return lines.join('\n');
}

/** Replace an existing managed block, or append one. Returns the new file text. */
export function upsertBlock(text: string, block: string): string {
  const s = text.indexOf(START.slice(0, 24));
  const e = text.indexOf(END);
  if (s >= 0 && e > s) return text.slice(0, s) + block + text.slice(e + END.length);
  return (text.trimEnd() ? text.trimEnd() + '\n\n' : '') + block + '\n';
}

export function removeBlock(text: string): string | null {
  const s = text.indexOf(START.slice(0, 24));
  const e = text.indexOf(END);
  if (s < 0 || e < s) return null;
  const before = text.slice(0, s).trimEnd();
  const after = text.slice(e + END.length).trim();
  if (!before && !after) return '';
  if (!after) return before + '\n';
  return (before ? before + '\n\n' : '') + after + '\n';
}

function targetFile(root: string, file?: string): string {
  if (file) return resolve(root, file);
  for (const f of ['CLAUDE.md', 'AGENTS.md']) if (existsSync(join(root, f))) return join(root, f);
  return join(root, 'CLAUDE.md');
}

export function runRules(io: IO, flags: { write?: boolean; remove?: boolean; file?: string; project?: string; days?: number }): number {
  const root = resolve(io.cwd, flags.project ?? '.');
  const file = targetFile(root, flags.file);
  const state = readState(io.home);

  if (flags.remove) {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const next = removeBlock(text);
    if (next === null) {
      io.stdout(`No agenticdone rules block found in ${tidyPath(file, io.home)}. Nothing to remove.\n`);
      return EXIT.ok;
    }
    writeFileSync(file, next);
    if (state.rules) delete state.rules[file];
    writeState(io.home, state);
    io.stdout(`Removed the agenticdone rules block from ${tidyPath(file, io.home)}. Everything else in the file is unchanged.\n`);
    return EXIT.ok;
  }

  const profile = buildProfile(root);
  const checklist = loadChecklist(root, profile);
  const suggestions = suggestCommands(profile);
  const commands = (checklist.items ?? [])
    .map((i) => i.run ?? (i.check ? suggestions[i.check] : undefined))
    .filter((c): c is string => !!c);
  const { analyses } = collect(io, { project: root, days: flags.days ?? 30 });
  const { slip, count } = mostCommonSlip(analyses);
  const block = buildRules([...new Set(commands)], slip);

  const why = {
    stale: `code changed after the last passing run (${count} time${count === 1 ? '' : 's'})`,
    no_run: `saying it was done without running the checks (${count} time${count === 1 ? '' : 's'})`,
    contradicted: `claiming success after a failed run (${count} time${count === 1 ? '' : 's'})`,
  };
  const out = [
    slip ? `Your agents' most common slip in this project: ${why[slip]}.` : `No slips found in this project's recent sessions. The rules still help keep it that way.`,
    '',
    block,
    '',
  ];
  if (!flags.write) {
    out.push(`Nothing written yet. To add this to ${tidyPath(file, io.home)}:  agenticdone rules --write`);
  } else {
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    writeFileSync(file, upsertBlock(text, block));
    state.rules = { ...(state.rules ?? {}), [file]: { installedAt: state.rules?.[file]?.installedAt ?? io.now() } };
    writeState(io.home, state);
    out.push(`Added to ${tidyPath(file, io.home)}. From now on, \`agenticdone\` shows a before/after line so you can see if it worked.`);
  }
  io.stdout(out.join('\n') + '\n');
  return EXIT.ok;
}
