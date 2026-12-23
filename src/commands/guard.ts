// `agenticdone guard`: install / remove / show the Claude Code Stop hook, and `agenticdone guard-hook`, which is
// what Claude Code runs when the agent tries to finish a turn.
//
// Rules from the design: never run tests ourselves; only act on a claim; one nudge per turn
// (stop_hook_active); fail open on any error; remove only our own entry.

import { existsSync, readFileSync, writeFileSync, copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { readClaudeCode } from '../readers/claude-code.ts';
import { mergeSubagent, sniffAgent } from '../sessions/discover.ts';
import { readCodex } from '../readers/codex.ts';
import { analyzeSession } from '../analyze.ts';
import type { Analysis } from '../analyze.ts';
import type { Judgement } from '../model/events.ts';
import { commandSegments } from '../runs/classify.ts';
import { readState, writeState, appendLine } from '../state.ts';
import { tidyPath } from './report.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';
import { UsageError } from '../cli/args.ts';

export const settingsPath = (home: string) => join(home, '.claude', 'settings.json');
const isOurs = (cmd: unknown) => typeof cmd === 'string' && cmd.includes('guard-hook') && /agenticdone/i.test(cmd);

type Settings = { hooks?: Record<string, { matcher?: string; hooks?: { type?: string; command?: string }[] }[]>; [k: string]: unknown };

function parseSettings(text: string | null): Settings {
  if (!text || !text.trim()) return {};
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v as Settings;
  } catch (e) {
    throw new UsageError(`Your Claude Code settings file is not valid JSON, so I did not touch it (${(e as Error).message}). Fix the file first, then run this again.`);
  }
}

/** Strip agenticdone's own entries from a Stop hook list; keep everyone else's untouched. */
function withoutOurs(settings: Settings): { settings: Settings; removed: number } {
  const stop = settings.hooks?.Stop;
  if (!Array.isArray(stop)) return { settings, removed: 0 };
  let removed = 0;
  const kept = stop
    .map((group) => {
      const hooks = (group.hooks ?? []).filter((h) => {
        if (isOurs(h.command)) {
          removed++;
          return false;
        }
        return true;
      });
      return { ...group, hooks };
    })
    .filter((g) => g.hooks.length > 0);
  const hooks = { ...settings.hooks };
  if (kept.length) hooks.Stop = kept;
  else delete hooks.Stop;
  const next: Settings = { ...settings, hooks };
  if (!Object.keys(hooks).length) delete next.hooks;
  return { settings: next, removed };
}

export function installHook(text: string | null, command: string): string {
  const { settings } = withoutOurs(parseSettings(text));
  const hooks = { ...(settings.hooks ?? {}) };
  hooks.Stop = [...(hooks.Stop ?? []), { hooks: [{ type: 'command', command }] }];
  return JSON.stringify({ ...settings, hooks }, null, 2) + '\n';
}

export function removeHook(text: string | null): { text: string; removed: number } {
  const { settings, removed } = withoutOurs(parseSettings(text));
  return { text: JSON.stringify(settings, null, 2) + '\n', removed };
}

export function installedCommand(text: string | null): string | null {
  const stop = parseSettings(text).hooks?.Stop ?? [];
  for (const g of stop) for (const h of g.hooks ?? []) if (isOurs(h.command)) return h.command!;
  return null;
}

const quote = (s: string) => (/^[A-Za-z0-9_./-]+$/.test(s) ? s : `"${s.replace(/(["\\$`])/g, '\\$1')}"`);

export function runGuard(io: IO, flags: { status?: boolean; remove?: boolean; mode?: string }, self: { node: string; script: string }): number {
  const file = settingsPath(io.home);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const state = readState(io.home);

  if (flags.status) {
    const cmd = installedCommand(text);
    if (!cmd) io.stdout(`agenticdone guard is not installed.\nInstall it:  agenticdone guard\n`);
    else {
      const since = state.guard?.installedAt ? ` since ${new Date(state.guard.installedAt).toDateString()}` : '';
      io.stdout(`agenticdone guard is on${since} (mode: ${/--mode warn/.test(cmd) ? 'warn' : 'nudge'}).\nSettings file: ${tidyPath(file, io.home)}\nTurn it off:  agenticdone guard --remove\n`);
    }
    return EXIT.ok;
  }

  const backup = () => {
    if (text === null) return null;
    const b = `${file}.agenticdone-backup`;
    copyFileSync(file, b);
    return b;
  };

  if (flags.remove) {
    const { text: next, removed } = removeHook(text);
    if (!removed) {
      io.stdout(`agenticdone guard was not installed. Nothing changed.\n`);
      return EXIT.ok;
    }
    const b = backup();
    writeFileSync(file, next);
    delete state.guard;
    writeState(io.home, state);
    io.stdout(`agenticdone guard removed. Only agenticdone's own hook was taken out; your other settings are unchanged.${b ? `\nBackup of the previous file: ${b}` : ''}\n`);
    return EXIT.ok;
  }

  const mode = flags.mode ?? 'nudge';
  if (mode !== 'nudge' && mode !== 'warn') throw new UsageError(`--mode must be "nudge" or "warn" (got "${mode}").`);
  const command = `${quote(self.node)} ${quote(self.script)} guard-hook --mode ${mode}`;
  const next = installHook(text, command);
  const b = backup();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, next);
  state.guard = { installedAt: state.guard?.installedAt ?? io.now(), mode, settingsFile: file };
  writeState(io.home, state);
  io.stdout(
    [
      `agenticdone guard is on (mode: ${mode}).`,
      mode === 'nudge'
        ? `When Claude Code says "done" or "tests pass" without a passing run after its last change, it is sent back once to run the checks.`
        : `When Claude Code says "done" or "tests pass" without a passing run after its last change, you see a warning. Nothing is blocked.`,
      `It never runs your tests itself, and if anything goes wrong inside the guard, Claude Code simply finishes as normal.`,
      `Settings file: ${tidyPath(file, io.home)}${b ? ` (backup: ${basename(b)})` : ''}`,
      `Check it:  agenticdone guard --status     Turn it off:  agenticdone guard --remove`,
      '',
    ].join('\n'),
  );
  return EXIT.ok;
}

const UNBACKED = new Set(['contradicted', 'stale', 'no_run']);

/** The message sent back to the agent. Specific, short, and it names the exact commands to run. */
export function buildReason(j: Judgement, a: Analysis): string {
  const cwd = a.session.cwd;
  const rel = (p: string) => (cwd && p.startsWith(cwd + '/') ? p.slice(cwd.length + 1) : basename(p));
  const cmdFor = (i: Judgement['items'][number]) => i.item.run ?? (i.lastRun ? commandSegments(i.lastRun.command)[0] : undefined) ?? (i.item.check ? a.suggestions[i.item.check] : undefined) ?? i.item.name;
  const problems: string[] = [];
  const toRun: string[] = [];
  for (const i of j.items) {
    if (!UNBACKED.has(i.result)) continue;
    const cmd = cmdFor(i);
    toRun.push(cmd);
    if (i.result === 'stale') problems.push(`${i.changedAfter.slice(0, 3).map(rel).join(', ')} changed after the last passing \`${cmd}\``);
    else if (i.result === 'no_run') problems.push(`\`${cmd}\` never ran`);
    else problems.push(`the last \`${cmd}\` failed`);
  }
  const claim = j.claim.type === 'done' ? 'that the work is done' : j.claim.check === 'test' ? 'that the tests pass' : 'that the typecheck passes';
  const dod = j.claim.type === 'done' ? " This project's definition of done needs these checks to pass after the last change." : '';
  return [
    `agenticdone: you said ${claim}, but ${problems.join('; ')}.${dod}`,
    `Run ${[...new Set(toRun)].map((c) => `\`${c}\``).join(' and ')} now and report the real result. If you cannot run it, say so instead of claiming success. Do not change or skip tests to make them pass.`,
  ].join(' ');
}

export async function runGuardHook(io: IO, flags: { mode?: string }): Promise<number> {
  try {
    const input = JSON.parse((await io.readStdin()) || '{}') as Record<string, unknown>;
    if (input.stop_hook_active === true) return EXIT.ok; // already nudged once this turn
    const path = typeof input.transcript_path === 'string' ? input.transcript_path : null;
    if (!path || !existsSync(path)) return EXIT.ok;
    // The same hook answers Claude Code and (unverified, see docs/guard.md) Codex: read whichever log it was given.
    const codex = sniffAgent(path) === 'codex';
    const lines = readFileSync(path, 'utf8').split('\n');
    const session = codex ? readCodex(lines, path) : readClaudeCode(lines, path);
    if (!session.cwd && typeof input.cwd === 'string') session.cwd = input.cwd;
    const subDir = join(path.replace(/\.jsonl$/, ''), 'subagents');
    if (!codex && existsSync(subDir)) {
      for (const f of readdirSync(subDir).filter((x) => x.endsWith('.jsonl'))) {
        mergeSubagent(session, readClaudeCode(readFileSync(join(subDir, f), 'utf8').split('\n'), join(subDir, f)));
      }
    }
    const turn = Math.max(0, ...session.events.map((e) => e.turn));
    const last = typeof input.last_assistant_message === 'string' ? input.last_assistant_message : null;
    if (last && last.trim()) {
      // The final message may not be in the transcript yet when the hook fires: use the hook's copy.
      session.events = session.events.filter((e) => !(e.kind === 'final_message' && e.turn === turn));
      session.events.push({ kind: 'final_message', at: io.now(), turn, text: last });
    }
    const analysis = analyzeSession(session);
    const j = analysis.judgements.filter((x) => x.turn === turn).at(-1);
    if (!j || !UNBACKED.has(j.verdict)) return EXIT.ok;
    const reason = buildReason(j, analysis);
    appendLine(io.home, 'guard.jsonl', { at: io.now(), verdict: j.verdict, mode: flags.mode ?? 'nudge' });
    if (flags.mode === 'warn') io.stdout(JSON.stringify({ systemMessage: reason }) + '\n');
    else io.stdout(JSON.stringify({ decision: 'block', reason }) + '\n');
    return EXIT.ok;
  } catch (e) {
    // Fail open: a broken checker must never block the user's work.
    try {
      appendLine(io.home, 'guard-errors.jsonl', { at: io.now(), error: String((e as Error)?.message ?? e).slice(0, 200) });
    } catch {
      /* nothing else we can do */
    }
    return EXIT.ok;
  }
}
