// agenticdone's own small, local state in ~/.agenticdone/: install dates (for the before/after number) and
// label answers. Never transcript text.

import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export type State = {
  guard?: { installedAt: number; mode: string; settingsFile: string };
  rules?: Record<string, { installedAt: number }>;
  /** What the user chose the one time we offered to save a definition of done, per project folder. */
  firstRun?: Record<string, { choice: 'saved' | 'later'; at: number }>;
  bar?: { installedAt: number; settingsFile: string; /** The status line that was there before --replace, put back by --remove. */ previous?: unknown };
};

export const stateDir = (home: string) => join(home, '.agenticdone');

export function readState(home: string): State {
  try {
    return JSON.parse(readFileSync(join(stateDir(home), 'state.json'), 'utf8')) as State;
  } catch {
    return {};
  }
}

export function writeState(home: string, state: State): void {
  mkdirSync(stateDir(home), { recursive: true });
  const file = join(stateDir(home), 'state.json');
  writeFileSync(file + '.tmp', JSON.stringify(state, null, 2) + '\n');
  renameSync(file + '.tmp', file);
}

/** The earliest moment a fix (rules or guard) was put in place, if any. */
export function fixSince(state: State): number | undefined {
  const dates = [state.guard?.installedAt, ...Object.values(state.rules ?? {}).map((r) => r.installedAt)].filter((d): d is number => typeof d === 'number');
  return dates.length ? Math.min(...dates) : undefined;
}

export function appendLine(home: string, name: string, obj: object): void {
  mkdirSync(stateDir(home), { recursive: true });
  appendFileSync(join(stateDir(home), name), JSON.stringify(obj) + '\n');
}

export function readLines<T>(home: string, name: string): T[] {
  const file = join(stateDir(home), name);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as T];
      } catch {
        return [];
      }
    });
}
