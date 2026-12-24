// The definition of done: `.agenticdone.json` if the project has one, otherwise a default built from what
// the project itself runs (CI first, then its own scripts and markers).

import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckKind, ChecklistItem } from '../model/events.ts';
import { checkGlob } from '../changes/glob.ts';
import type { Profile } from '../project/profile.ts';

export const CONFIG_FILE = '.agenticdone.json';
export const MAX_FILE_BYTES = 1_000_000;
export const MAX_ITEMS = 200;

/** A plain-language refusal if the file is too big to be a real definition of done, else null. Checked before reading. */
export function fileSizeProblem(path: string): string | null {
  const size = statSync(path).size;
  return size > MAX_FILE_BYTES ? `${CONFIG_FILE} is ${Math.round(size / 1024)} KB, which is too big to be a definition of done (1 MB at most). Trim it, or delete it and run "agenticdone init" to start again.` : null;
}

export type Checklist = {
  items: ChecklistItem[] | null;
  source: 'file' | 'ci' | 'project' | 'none';
  /** Set when .agenticdone.json exists but could not be used; the default is used instead. */
  warning?: string;
};

const NAMES: Record<CheckKind, string> = { test: 'tests', typecheck: 'typecheck' };
const KINDS = new Set<string>(['test', 'typecheck']);

/** Parse `.agenticdone.json` text. Throws an Error with a plain-language message on any problem. */
export function parseConfig(text: string): ChecklistItem[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`${CONFIG_FILE} is not valid JSON (${(e as Error).message}). Plain JSON only: no comments or trailing commas.`);
  }
  const done = (data as { done?: unknown })?.done;
  if (!Array.isArray(done)) throw new Error(`${CONFIG_FILE} needs a "done" list, like: { "done": [ { "name": "tests", "run": "npm test" } ] }`);
  if (done.length > MAX_ITEMS) throw new Error(`${CONFIG_FILE} has ${done.length} items; ${MAX_ITEMS} is the most I will read. Remove the ones you do not need.`);
  const items: ChecklistItem[] = [];
  done.forEach((raw, i) => {
    const where = `${CONFIG_FILE}: done[${i}]`;
    if (!raw || typeof raw !== 'object') throw new Error(`${where} must be an object with "name" and "run".`);
    const { off } = raw as Record<string, unknown>;
    if (off === true) return;
    const { name, run, check, when, also, source } = raw as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim()) throw new Error(`${where} needs a "name", for example "tests".`);
    if (also !== undefined && also !== 'test-file-changed') throw new Error(`${where} "also" must be "test-file-changed".`);
    if (source !== undefined && source !== 'scan') throw new Error(`${where} "source" must be "scan" when present.`);
    if (run !== undefined && (typeof run !== 'string' || !run.trim())) throw new Error(`${where} "run" must be the command, for example "npm test".`);
    if (check !== undefined && (typeof check !== 'string' || !KINDS.has(check))) throw new Error(`${where} "check" must be "test" or "typecheck".`);
    if (run === undefined && check === undefined && also === undefined) throw new Error(`${where} needs a "run" command (or "check": "test" / "typecheck").`);
    if (also !== undefined && (run !== undefined || check !== undefined)) throw new Error(`${where} a companion rule is not a command: remove "also", or move the "run"/"check" into a separate item.`);
    let parsedWhen: { changed: string[] } | undefined;
    if (when !== undefined) {
      const changed = (when as { changed?: unknown } | null)?.changed;
      if (!when || typeof when !== 'object' || Array.isArray(when) || !Array.isArray(changed)) throw new Error(`${where} "when" must look like { "changed": ["src/**"] }.`);
      if (changed.length === 0) throw new Error(`${where} "when.changed" needs at least one pattern, for example ["src/**"].`);
      if (changed.length > 50) throw new Error(`${where} "when.changed" has ${changed.length} patterns; 50 is the most.`);
      for (const p of changed) {
        const problem = checkGlob(p);
        if (problem) throw new Error(`${where} "when.changed" pattern "${String(p)}" ${problem}.`);
      }
      parsedWhen = { changed: changed as string[] };
    }
    items.push({
      name: name.trim(),
      ...(run ? { run: (run as string).trim() } : {}),
      ...(check ? { check: check as CheckKind } : {}),
      ...(parsedWhen ? { when: parsedWhen } : {}),
      ...(also ? { also: 'test-file-changed' as const } : {}),
      ...(source ? { source: 'scan' as const } : {}),
    });
  });
  return items;
}

export function defaultChecklist(profile: Profile): Checklist {
  const fromKinds = (kinds: Set<CheckKind>) => (['test', 'typecheck'] as CheckKind[]).filter((k) => kinds.has(k)).map((k) => ({ name: NAMES[k], check: k }));
  if (profile.ciChecks.size) return { items: fromKinds(profile.ciChecks), source: 'ci' };
  if (profile.localChecks.size) return { items: fromKinds(profile.localChecks), source: 'project' };
  return { items: null, source: 'none' };
}

export function loadChecklist(root: string | undefined, profile: Profile): Checklist {
  if (!root || !existsSync(root)) return { items: null, source: 'none' };
  const path = join(root, CONFIG_FILE);
  if (existsSync(path)) {
    try {
      const big = fileSizeProblem(path);
      if (big) throw new Error(big);
      const items = parseConfig(readFileSync(path, 'utf8'));
      return { items, source: 'file' };
    } catch (e) {
      return { ...defaultChecklist(profile), warning: (e as Error).message };
    }
  }
  return defaultChecklist(profile);
}
