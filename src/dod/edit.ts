// Pure edits to the definition-of-done file's list. Rules that keep it safe to re-run the scan:
// items the scan wrote carry source "scan" and are the only ones it may replace.

import { checkGlob } from '../changes/glob.ts';
import { MAX_ITEMS } from './load.ts';

export type FileItem = { name: string; run?: string; check?: string; when?: { changed: string[] }; also?: string; off?: boolean; source?: string };

/** The list as it should be written: only file fields (never the reasons shown on screen). */
export function toFileItems(items: FileItem[]): FileItem[] {
  return items.map(({ name, run, check, when, also, off, source }) => ({
    name,
    ...(run ? { run } : {}),
    ...(check ? { check } : {}),
    ...(when ? { when } : {}),
    ...(also ? { also } : {}),
    ...(off ? { off } : {}),
    ...(source ? { source } : {}),
  }));
}

/**
 * Replace the scan's own items with a fresh scan. The user's items are returned untouched (same objects),
 * and a suggested rule the user switched on (removed "off") stays on rather than being switched back off.
 */
export function refreshScanItems(file: FileItem[], proposed: FileItem[]): FileItem[] {
  const mine = file.filter((i) => i.source !== 'scan');
  const taken = new Set(mine.map((i) => i.name.toLowerCase()));
  const fresh = toFileItems(proposed).filter((i) => !taken.has(i.name.toLowerCase()));
  // Keep each scan item at the position of the one it replaces; new ones go at the end.
  const out: FileItem[] = [];
  const used = new Set<string>();
  for (const i of file) {
    if (i.source !== 'scan') {
      out.push(i);
      continue;
    }
    const next = fresh.find((f) => f.name.toLowerCase() === i.name.toLowerCase());
    if (!next) continue;
    used.add(next.name.toLowerCase());
    if (next.off && !i.off) {
      const { off: _off, ...on } = next;
      out.push(on);
    } else out.push(next);
  }
  for (const f of fresh) if (!used.has(f.name.toLowerCase())) out.push(f);
  return out;
}

export function addItem(file: FileItem[], input: { name: string; run: string; when?: string[] }): FileItem[] {
  const name = input.name.trim();
  const run = input.run.trim();
  if (!name) throw new Error('A check needs a name, for example "checkout smoke".');
  if (!run) throw new Error('A check needs a command, for example "npm run smoke:checkout".');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error('The name cannot contain control characters (such as a new line or an escape code).');
  if (name.length > 80) throw new Error('The name is too long (80 characters at most).');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(run)) throw new Error(/[\r\n]/.test(run) ? 'The command must be one line.' : 'The command cannot contain control characters (such as an escape code).');
  if (!/^[\w.\/~$\"']/.test(run)) throw new Error(`"${run}" does not start like a command. Start with the program to run, for example "npm run smoke:checkout".`);
  if (run.length > 300) throw new Error('The command is too long (300 characters at most).');
  if (file.length >= MAX_ITEMS) throw new Error(`There are already ${file.length} checks, which is the most I will keep (${MAX_ITEMS}). Remove one you do not need first.`);
  if (file.some((i) => i.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a check called "${name}". Pick another name, or edit that one in the file.`);
  for (const p of input.when ?? []) {
    const problem = checkGlob(p);
    if (problem) throw new Error(`The pattern "${p}" ${problem}.`);
  }
  return [...file, { name, run, ...(input.when?.length ? { when: { changed: input.when } } : {}) }];
}
