// `agenticdone start` and `agenticdone remove`: the two commands to remember.
//
//   start   turns on the live status bar in Claude Code (add --guard to also turn on the live check)
//   remove  turns off everything agenticdone put into Claude Code, in one step, from any session
//
// Both only touch agenticdone's own entries in ~/.claude/settings.json. A status line you already had is
// kept, and put back by `remove`.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { removeHook, parseSettings, runGuard, settingsPath } from './guard.ts';
import type { Settings } from './guard.ts';
import { isOurs, runBar } from './bar.ts';
import { readState, writeState } from '../state.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';

type Self = { node: string; script: string };

export function runStart(io: IO, flags: { guard?: boolean; replace?: boolean; mode?: string }, self: Self): number {
  const code = runBar(io, { replace: flags.replace }, self, 'start');
  if (code !== EXIT.ok) return code;
  if (flags.guard) {
    io.stdout('\n');
    return runGuard(io, { mode: flags.mode }, self);
  }
  io.stdout(`\nWant the live check too? It sends the agent back once when it says "done" without proof:  agenticdone start --guard\n`);
  return EXIT.ok;
}

export function runRemove(io: IO): number {
  const file = settingsPath(io.home);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const state = readState(io.home);

  // One pass, one backup: take out our Stop hook (the guard), then our status line (the bar).
  const guard = removeHook(text);
  const settings: Settings = parseSettings(guard.text);
  const barWasOurs = isOurs(settings.statusLine?.command);
  const previous = state.bar?.previous as Settings['statusLine'] | undefined;
  if (barWasOurs) {
    if (previous) settings.statusLine = previous;
    else delete settings.statusLine;
  }

  const lines: string[] = [];
  if (guard.removed || barWasOurs) {
    copyFileSync(file, `${file}.agenticdone-backup`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    delete state.guard;
    delete state.bar;
    writeState(io.home, state);
    if (barWasOurs) lines.push(`Removed the status bar.${previous ? ' Your previous status line is back.' : ''}`);
    if (guard.removed) lines.push('Removed the live guard.');
    lines.push(`Your other settings are unchanged. Backup of the previous file: ${basename(file)}.agenticdone-backup`);
    lines.push('Restart Claude Code (or open a new session) and it is gone.');
  } else {
    lines.push('Nothing to remove: agenticdone is not installed in Claude Code.');
  }
  if (state.rules && Object.keys(state.rules).length) {
    lines.push(`A note that "agenticdone rules --write" added to a CLAUDE.md or AGENTS.md is still there. Remove it with:  agenticdone rules --remove`);
  }
  lines.push('Turn the bar back on any time:  agenticdone start');
  io.stdout(lines.join('\n') + '\n');
  return EXIT.ok;
}
