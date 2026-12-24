// Command dispatch. Pure of process globals: everything comes in through `io`, so it is testable.

import { parseArgs, UsageError } from './args.ts';
import { EXIT } from './io.ts';
import type { IO } from './io.ts';
import { runReport } from '../commands/report.ts';
import { maybeFirstRun } from '../commands/firstrun.ts';
import { runInit } from '../commands/init.ts';
import { runDemo } from '../commands/demo.ts';
import { runRules } from '../commands/rules.ts';
import { runGuard, runGuardHook } from '../commands/guard.ts';
import { runLabel } from '../commands/label.ts';
import { runBar, runBarLine } from '../commands/bar.ts';
import { runRemove, runStart } from '../commands/lifecycle.ts';

declare const __AGENTICDONE_VERSION__: string;
export const VERSION = typeof __AGENTICDONE_VERSION__ !== 'undefined' ? __AGENTICDONE_VERSION__ : '0.0.0-dev';

const COMMANDS = ['report', 'demo', 'init', 'rules', 'guard', 'guard-hook', 'start', 'remove', 'bar', 'bar-line', 'label', 'help'];

const SPEC = {
  days: 'number',
  agent: 'string',
  project: 'string',
  path: 'string',
  json: 'boolean',
  counts: 'boolean',
  all: 'boolean',
  write: 'boolean',
  add: 'boolean',
  when: 'string',
  refresh: 'boolean',
  'no-input': 'boolean',
  dir: 'string',
  remove: 'boolean',
  file: 'string',
  status: 'boolean',
  replace: 'boolean',
  mode: 'string',
  guard: 'boolean',
  summary: 'boolean',
  sample: 'number',
  help: 'boolean',
  version: 'boolean',
} as const;

export const HELP = `agenticdone: did your AI coding agent really finish?

Reads the session logs your coding agent already keeps (Claude Code, Codex), on this computer
only, and shows every time it said "done" or "tests pass" without the checks your project needs
passing after its last change.

Usage
  agenticdone                      report on the last 30 days of sessions
  agenticdone demo                 the same report on made-up sessions: see it before you use it
  agenticdone init                 show (or --write) this project's definition of done, .agenticdone.json
  agenticdone rules                a short note for your agent's instructions file (--write to add it)
  agenticdone guard                catch unbacked "done" live in Claude Code (--status, --remove)
  agenticdone start                turn on the live status bar in Claude Code (--guard also turns on the live check)
  agenticdone remove               turn off everything agenticdone put into Claude Code, in one step
  agenticdone bar                  a progress bar at the bottom of Claude Code: % of checks passed and the stage (--status, --remove)
  agenticdone label                mark verdicts right or wrong, to measure accuracy (--summary)

Report options
  --days N                   how far back to look (default 30)
  --agent claude|codex       only one agent
  --project PATH             only sessions in this project folder
  --path DIR                 read transcripts from DIR instead of the default places
  --all                      list every claim, newest first
  --json                     full report as JSON
  --counts                   numbers only, safe to share (no paths, code or text)

Other options
  init --write [--dir PATH]  write .agenticdone.json (never overwrites)
  init --add NAME COMMAND [--when GLOB]  add your own check, e.g. only when src/checkout/** changes
  init --refresh             re-learn the checks init wrote; your own are never touched
  rules --write | --remove [--file CLAUDE.md|AGENTS.md]
  guard --mode nudge|warn    nudge (default) sends the agent back once; warn only tells you
  bar --replace              use our bar even if you already have a status line (yours comes back on --remove)
  label --sample N | --summary [--json]

Nothing leaves your computer: no network, no accounts, no telemetry.
Exit codes: 0 ok · 1 refused (e.g. file exists) · 2 bad arguments · 3 no transcripts found
`;

export async function main(argv: string[], io: IO, self: { node: string; script: string }): Promise<number> {
  try {
    const { command, flags, rest } = parseArgs(argv, COMMANDS, SPEC);
    if (flags.version) {
      io.stdout(`agenticdone ${VERSION}\n`);
      return EXIT.ok;
    }
    if (flags.help || command === 'help') {
      io.stdout(HELP);
      return EXIT.ok;
    }
    const f = flags as Record<string, never>;
    if (command === 'init' && argv.filter((a) => a === '--when' || a.startsWith('--when=')).length > 1) {
      throw new UsageError('Give --when once. For several patterns, add them as separate items (run the command again with another name) or edit .agenticdone.json.');
    }
    switch (command) {
      case null:
      case 'report': {
        const code = runReport(io, f);
        if (code === EXIT.ok || code === EXIT.noTranscripts) await maybeFirstRun(io, f);
        return code;
      }
      case 'demo':
        return runDemo(io, f);
      case 'init':
        return runInit(io, f, rest);
      case 'rules':
        return runRules(io, f);
      case 'guard':
        return runGuard(io, f, self);
      case 'guard-hook':
        return await runGuardHook(io, f);
      case 'start':
        return runStart(io, f, self);
      case 'remove':
        return runRemove(io);
      case 'bar':
        return runBar(io, f, self);
      case 'bar-line':
        return await runBarLine(io);
      case 'label':
        return await runLabel(io, f);
      default:
        throw new UsageError(`Unknown command "${command}".`);
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.stderr(`agenticdone: ${e.message}\n`);
      return EXIT.usage;
    }
    io.stderr(`agenticdone: something went wrong: ${(e as Error)?.message ?? e}\nThis is a bug. Re-run with the same options; if it repeats, please report it with the message above (no transcript content needed).\n`);
    return EXIT.failed;
  }
}
