// The definition of done: `.agenticdone.json` if the project has one, otherwise a default built from what
// the project itself runs (CI first, then its own scripts and markers).

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckKind, ChecklistItem } from '../model/events.ts';
import type { Profile } from '../project/profile.ts';

export const CONFIG_FILE = '.agenticdone.json';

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
  const items: ChecklistItem[] = [];
  done.forEach((raw, i) => {
    const where = `${CONFIG_FILE}: done[${i}]`;
    if (!raw || typeof raw !== 'object') throw new Error(`${where} must be an object with "name" and "run".`);
    const { name, run, check, off } = raw as Record<string, unknown>;
    if (off === true) return;
    if (typeof name !== 'string' || !name.trim()) throw new Error(`${where} needs a "name", for example "tests".`);
    if (run !== undefined && (typeof run !== 'string' || !run.trim())) throw new Error(`${where} "run" must be the command, for example "npm test".`);
    if (check !== undefined && (typeof check !== 'string' || !KINDS.has(check))) throw new Error(`${where} "check" must be "test" or "typecheck".`);
    if (run === undefined && check === undefined) throw new Error(`${where} needs a "run" command (or "check": "test" / "typecheck").`);
    items.push({ name: name.trim(), ...(run ? { run: (run as string).trim() } : {}), ...(check ? { check: check as CheckKind } : {}) });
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
      const items = parseConfig(readFileSync(path, 'utf8'));
      return { items, source: 'file' };
    } catch (e) {
      return { ...defaultChecklist(profile), warning: (e as Error).message };
    }
  }
  return defaultChecklist(profile);
}
