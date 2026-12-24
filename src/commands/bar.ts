// `agenticdone bar`: put a one-line progress bar at the bottom of Claude Code (its "status line"), and
// `agenticdone bar-line`, which is what Claude Code runs to draw it.
//
// Same rules as the guard: read-only (never runs your tests), local only, fails safe, and only ever removes
// or replaces its own entry.

import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import { analyzeSession } from '../analyze.ts';
import { computeProgress, renderBar } from '../progress.ts';
import { followWork, loadTranscript } from '../sessions/live.ts';
import { readState, writeState, appendLine } from '../state.ts';
import { parseSettings, quote, settingsPath } from './guard.ts';
import type { Settings } from './guard.ts';
import { tidyPath } from './report.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';

export const isOurs = (cmd: unknown) => typeof cmd === 'string' && cmd.includes('bar-line') && /agenticdone/i.test(cmd);
const short = (s: string) => (s.length > 70 ? s.slice(0, 67) + '...' : s);

export function runBar(io: IO, flags: { status?: boolean; remove?: boolean; replace?: boolean }, self: { node: string; script: string }, cmd = 'bar'): number {
  const file = settingsPath(io.home);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const settings: Settings = parseSettings(text);
  const current = settings.statusLine;
  const ours = isOurs(current?.command);
  const state = readState(io.home);

  const save = (next: Settings) => {
    if (text !== null) copyFileSync(file, `${file}.agenticdone-backup`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  };
  const backupNote = text !== null ? `\nBackup of the previous file: ${basename(file)}.agenticdone-backup` : '';

  if (flags.status) {
    if (ours) io.stdout(`agenticdone bar is on.\nSettings file: ${tidyPath(file, io.home)}\nTurn it off:  agenticdone bar --remove\n`);
    else if (current?.command) io.stdout(`agenticdone bar is not installed. You have your own status line (${short(current.command)}).\nSwitch to ours (yours is saved and comes back on --remove):  agenticdone bar --replace\n`);
    else io.stdout(`agenticdone bar is not installed.\nInstall it:  agenticdone bar\n`);
    return EXIT.ok;
  }

  if (flags.remove) {
    if (!ours) {
      io.stdout(current ? `The status line in your settings is not agenticdone's, so I left it alone. Nothing changed.\n` : `agenticdone bar was not installed. Nothing changed.\n`);
      return EXIT.ok;
    }
    const next = { ...settings };
    const previous = state.bar?.previous as Settings['statusLine'] | undefined;
    if (previous) next.statusLine = previous;
    else delete next.statusLine;
    save(next);
    delete state.bar;
    writeState(io.home, state);
    io.stdout(`agenticdone bar removed.${previous ? ' Your previous status line is back.' : ''} Your other settings are unchanged.${backupNote}\n`);
    return EXIT.ok;
  }

  if (current && !ours && !flags.replace) {
    io.stderr(
      [
        `You already have a Claude Code status line (it runs: ${short(current.command ?? 'something')}). Claude Code can show only one, so I did not change it.`,
        `  Use ours instead (yours is saved and comes back with "agenticdone remove"):  agenticdone ${cmd} --replace`,
        `  Or keep yours and add ours to it: call "agenticdone bar-line" from your own script. It reads the same JSON on stdin and prints one line.`,
        '',
      ].join('\n'),
    );
    return EXIT.failed;
  }

  const command = `${quote(self.node)} ${quote(self.script)} bar-line`;
  const next: Settings = { ...settings, statusLine: { type: 'command', command } };
  save(next);
  state.bar = { installedAt: state.bar?.installedAt ?? io.now(), settingsFile: file, ...(ours ? { previous: state.bar?.previous } : current ? { previous: current } : {}) };
  writeState(io.home, state);
  io.stdout(
    [
      `agenticdone bar is on. At the bottom of Claude Code you will see where this session stands, for example:`,
      `  agenticdone · ██████░░░░ 60% (3/5) · Checking: lint still to run`,
      `The percentage is how many of your project's checks (tests, typecheck...) have passed since the agent's last code change: 3/5 means 3 of 5.`,
      `It is not how finished the feature is: that part is still your call.`,
      `It only reads the session log. It never runs your tests, and nothing leaves your computer.`,
      `Settings file: ${tidyPath(file, io.home)}${current && !ours ? ' (your previous status line was saved)' : ''}`,
      `Restart Claude Code to see it.   Check it:  agenticdone bar --status     Turn it off:  agenticdone bar --remove`,
      '',
    ].join('\n'),
  );
  return EXIT.ok;
}

/** What Claude Code runs to draw the bar. Reads its JSON on stdin, prints one line. Never throws, never blocks. */
export async function runBarLine(io: IO): Promise<number> {
  const color = !io.env.NO_COLOR;
  try {
    const input = JSON.parse((await io.readStdin()) || '{}') as Record<string, unknown>;
    const path = typeof input.transcript_path === 'string' ? input.transcript_path : null;
    if (!path || !existsSync(path)) {
      io.stdout('agenticdone · ready when you are\n');
      return EXIT.ok;
    }
    const cwd = typeof input.cwd === 'string' ? input.cwd : undefined;
    const session = loadTranscript(path, cwd);
    const opened = session.cwd;
    const moved = followWork(session);
    const analysis = analyzeSession(session);
    const where = moved && moved !== opened ? basename(moved) : undefined;
    io.stdout(renderBar(computeProgress(analysis.session, analysis.checklist.items, analysis.judgements, analysis.classify, where), color) + '\n');
  } catch (e) {
    try {
      appendLine(io.home, 'bar-errors.jsonl', { at: io.now(), error: String((e as Error)?.message ?? e).slice(0, 200) });
    } catch {
      /* nothing else we can do */
    }
    io.stdout('agenticdone · status unavailable\n');
  }
  return EXIT.ok;
}
