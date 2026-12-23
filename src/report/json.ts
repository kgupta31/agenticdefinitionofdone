// Machine-readable output. `--counts` is numbers only: safe to paste anywhere (the M0 test).

import type { Summary } from './summarize.ts';

export const JSON_SCHEMA_VERSION = 1;

export function renderJson(s: Summary, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ schema: JSON_SCHEMA_VERSION, ...s, ...extra }, null, 2) + '\n';
}

export function renderCounts(s: Summary): string {
  const counts = {
    schema: JSON_SCHEMA_VERSION,
    days: s.days,
    sessions: s.sessions.total,
    sessions_by_agent: s.sessions.byAgent,
    claims: s.claims,
    backed: s.counts.backed,
    contradicted: s.counts.contradicted,
    stale: s.counts.stale,
    no_run: s.counts.no_run,
    could_not_check: s.counts.unknown,
    no_checklist: s.noChecklist,
    unbacked_pct: s.overall.pct,
    quiet_turns: s.quietTurns,
    by_agent: Object.fromEntries(s.byAgent.map((a) => [a.agent, { unbacked: a.unbacked, checkable: a.checkable }])),
    trend: s.trend && {
      recent: { unbacked: s.trend.recent.unbacked, checkable: s.trend.recent.checkable },
      earlier: { unbacked: s.trend.earlier.unbacked, checkable: s.trend.earlier.checkable },
    },
  };
  return JSON.stringify(counts, null, 2) + '\n';
}
