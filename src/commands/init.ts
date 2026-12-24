// `agenticdone init`: show (and save) the project's definition of done, learned from what the codebase
// already runs. `--write` saves it, `--refresh` re-learns the scan's own items, `--add` adds your own check.

import { existsSync, readFileSync } from 'node:fs';
import { stripControls } from '../redact.ts';
import { basename, join, resolve } from 'node:path';
import { buildProfile } from '../project/profile.ts';
import { proposeChecklist } from '../project/checks.ts';
import { proposeAll } from '../project/propose.ts';
import { proposalSections } from './proposal-screen.ts';
import { CONFIG_FILE, fileSizeProblem, parseConfig } from '../dod/load.ts';
import { writeDefinition } from '../dod/write.ts';
import { addItem, refreshScanItems, toFileItems } from '../dod/edit.ts';
import type { FileItem } from '../dod/edit.ts';
import { UsageError } from '../cli/args.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';

export { proposeChecklist };

type InitFlags = { write?: boolean; dir?: string; add?: boolean; when?: string; refresh?: boolean };

/** The existing file as a plain object with a `done` list, or a plain-language refusal. Other keys are kept. */
function readExisting(target: string): { doc: Record<string, unknown>; done: FileItem[] } {
  const big = fileSizeProblem(target);
  if (big) throw new UsageError(`${big} I did not change it.`);
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(target, 'utf8'));
  } catch (e) {
    throw new UsageError(`${CONFIG_FILE} is not valid JSON (${(e as Error).message}), so I did not change it. Fix it by hand (plain JSON, no comments), then run this again.`);
  }
  const done = (doc as { done?: unknown } | null)?.done;
  try {
    parseConfig(JSON.stringify(doc)); // reuse the reader's own plain-language messages for any malformed item
  } catch (e) {
    throw new UsageError(`${(e as Error).message} I did not change the file. Fix that by hand, then run this again.`);
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(done)) {
    throw new UsageError(`${CONFIG_FILE} needs a "done" list, so I did not change it. Example: { "done": [ { "name": "tests", "run": "npm test" } ] }`);
  }
  return { doc: doc as Record<string, unknown>, done: done as FileItem[] };
}

function save(root: string, doc: Record<string, unknown>, done: FileItem[]): void {
  try {
    writeDefinition(root, { ...doc, done }, { overwrite: true });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function runInit(io: IO, flags: InitFlags, rest: string[] = []): number {
  const modes = [flags.write, flags.add, flags.refresh].filter(Boolean).length;
  if (modes > 1) throw new UsageError('Pick one of --write, --add or --refresh at a time.');
  if (flags.when !== undefined && !flags.add) throw new UsageError('--when only works together with --add, for example: agenticdone init --add "checkout smoke" "npm run smoke:checkout" --when "src/checkout/**"');

  const root = resolve(io.cwd, flags.dir ?? '.');
  const target = join(root, CONFIG_FILE);

  if (flags.add) {
    if (rest.length > 2) throw new UsageError(`--add takes a name and ONE command, so put the command in quotes, for example: agenticdone init --add "smoke" "npm run smoke". I got ${rest.length} words after --add.`);
    const [name, command] = rest;
    if (!name || !command) throw new UsageError('--add needs a name and a command, for example: agenticdone init --add "checkout smoke" "npm run smoke:checkout"');
    const fileExisted = existsSync(target);
    const proposal = fileExisted ? null : proposeAll(root, buildProfile(root));
    const existing = fileExisted ? readExisting(target) : { doc: {}, done: toFileItems(proposal!.items) };
    let next: FileItem[];
    try {
      next = addItem(existing.done, { name, run: command, when: flags.when !== undefined ? [flags.when] : undefined });
    } catch (e) {
      throw new UsageError((e as Error).message);
    }
    save(root, existing.doc, next);
    const lines = [`Added "${name.trim()}" to ${CONFIG_FILE}. ${plural(next.length, 'check', 'checks')} now. Run agenticdone to see it in your reports.`];
    if (!fileExisted && proposal!.items.length) lines.push(`Started from what I learned about your project, so nothing was lost.`);
    io.stdout(lines.join('\n') + '\n');
    return EXIT.ok;
  }

  if (flags.refresh) {
    if (!existsSync(target)) throw new UsageError(`There is no ${CONFIG_FILE} to refresh yet. Run "agenticdone init --write" to create it first.`);
    const existing = readExisting(target);
    const proposal = proposeAll(root, buildProfile(root));
    const next = refreshScanItems(existing.done, proposal.items);
    const own = existing.done.filter((i) => i.source !== 'scan').length;
    const same = JSON.stringify(next) === JSON.stringify(existing.done);
    if (!same) save(root, existing.doc, next);
    const head = same ? `${CONFIG_FILE} already matches what I learned, so nothing changed.` : `Refreshed the checks I had learned in ${CONFIG_FILE}.`;
    io.stdout(`${head}${own ? ` Your own ${own === 1 ? 'item was' : `${own} items were`} not touched.` : ''}\n`);
    return EXIT.ok;
  }

  const profile = buildProfile(root);
  const proposal = proposeAll(root, profile);
  const items = proposal.items;
  const out: string[] = [`agenticdone init · project: ${stripControls(basename(root))}`, ''];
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

  if (flags.write) {
    if (existsSync(target)) {
      io.stdout(`${CONFIG_FILE} already exists, so I left it alone. Edit it, or delete it and run this again. To re-learn what I found without touching your own items: agenticdone init --refresh\n`);
      return EXIT.failed;
    }
    save(root, {}, toFileItems(items));
    io.stdout(`Wrote ${CONFIG_FILE} with ${plural(items.length, 'item', 'items')}. Commit it so your whole team shares one definition of done.\nAdd a check of your own any time: agenticdone init --add "name" "command"\n`);
    return EXIT.ok;
  }

  const saved = existsSync(target);
  out.push(saved ? `Here is what "done" could mean for this project. You already have ${CONFIG_FILE}, and this does not change it.` : `Here is what "done" could mean for this project. Nothing is saved yet.`);
  out.push(`I learned it from: ${profile.sources.join(', ') || 'project files'}.`, '');

  out.push(...proposalSections(proposal, false));
  out.push('What to do next');
  if (saved) {
    out.push(`  1. Re-learn what I found, keeping your own checks:  agenticdone init --refresh`);
    out.push(`  2. Add a check of your own:  agenticdone init --add "checkout smoke" "npm run smoke:checkout"`);
    out.push(`  3. Or edit ${CONFIG_FILE} by hand. It is plain JSON.`);
  } else {
    out.push(`  1. Save this:                agenticdone init --write`);
    out.push(`  2. Add a check of your own:  agenticdone init --add "checkout smoke" "npm run smoke:checkout"`);
    out.push(`  3. Or edit ${CONFIG_FILE} by hand. It is plain JSON.`);
  }
  io.stdout(out.join('\n') + '\n');
  return EXIT.ok;
}
