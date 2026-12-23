// `agenticdone` (the history report): read past sessions, judge every claim, print the summary.

import { realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import type { Agent } from '../model/events.ts';
import { discoverFiles, loadSessions } from '../sessions/discover.ts';
import { analyzeSession, ProjectCache } from '../analyze.ts';
import type { Analysis } from '../analyze.ts';
import { listClaims, summarize } from '../report/summarize.ts';
import { renderTerminal } from '../report/terminal.ts';
import { renderCounts, renderJson } from '../report/json.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';
import { UsageError } from '../cli/args.ts';
import { fixSince, readState } from '../state.ts';

export type ReportFlags = { days?: number; agent?: string; project?: string; path?: string; json?: boolean; counts?: boolean; all?: boolean };

export function agentFlag(v: string | undefined): Agent | undefined {
  if (v === undefined) return undefined;
  if (v === 'claude' || v === 'claude-code') return 'claude-code';
  if (v === 'codex') return 'codex';
  throw new UsageError(`--agent must be "claude" or "codex" (got "${v}").`);
}

/** Shared by report, rules and label: sessions → analyses, filtered by project. */
export function collect(io: IO, flags: ReportFlags): { analyses: Analysis[]; searched: string[]; found: number; days: number } {
  const days = flags.days ?? 30;
  const { files, searched } = discoverFiles({ home: io.home, days, agent: agentFlag(flags.agent), path: flags.path ? resolve(io.cwd, flags.path) : undefined, now: io.now() });
  let { sessions } = loadSessions(files);
  if (flags.project) {
    const root = realPath(resolve(io.cwd, flags.project));
    sessions = sessions.filter((s) => {
      if (!s.cwd) return false;
      const cwd = realPath(s.cwd);
      return cwd === root || cwd.startsWith(root + sep);
    });
  }
  const projects = new ProjectCache();
  return { analyses: sessions.map((s) => analyzeSession(s, projects)), searched, found: files.length, days };
}

export function runReport(io: IO, flags: ReportFlags): number {
  if (flags.json && flags.counts) throw new UsageError('Use --json or --counts, not both.');
  const { analyses, searched, found, days } = collect(io, flags);
  if (found === 0) {
    io.stderr(
      [
        `agenticdone: no agent sessions found from the last ${days} days.`,
        `Looked in:`,
        ...searched.map((s) => `  ${s}`),
        `If your transcripts live somewhere else, point at them:  agenticdone --path /path/to/transcripts`,
        `Or look further back:  agenticdone --days 90`,
        '',
      ].join('\n'),
    );
    return EXIT.noTranscripts;
  }
  const summary = summarize(analyses, { days, now: io.now(), fixSince: fixSince(readState(io.home)) });
  if (flags.counts) io.stdout(renderCounts(summary));
  else if (flags.json) io.stdout(renderJson(summary, flags.all ? { claimsList: listClaims(analyses) } : {}));
  else {
    const color = useColor(io);
    io.stdout(renderTerminal(summary, { color, home: io.home, all: flags.all ? listClaims(analyses) : undefined }));
  }
  return EXIT.ok;
}

/** Colour follows the usual conventions: NO_COLOR wins, FORCE_COLOR turns it on, otherwise only on a terminal. */
export function useColor(io: IO): boolean {
  if (io.env.NO_COLOR) return false;
  if (io.env.FORCE_COLOR && io.env.FORCE_COLOR !== '0') return true;
  return io.isTTY && io.env.TERM !== 'dumb';
}

/** Resolve links (on macOS /tmp and /var point into /private), so one folder always compares equal. */
export function realPath(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return p; // the folder may be gone; compare as written
  }
}

/** Show paths under the home folder as ~/..., the way people write them. */
export function tidyPath(p: string, home: string): string {
  if (!home) return p;
  for (const h of new Set([home, realPath(home)])) if (p === h || p.startsWith(h + sep)) return '~' + p.slice(h.length);
  return p;
}
