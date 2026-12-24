// Turn per-claim verdicts into the report's numbers, applying the honesty rules from the design:
// contradicted and unverified kept apart, "could not check" always visible, no percentages on
// small samples, nothing guessed.

import { basename } from 'node:path';
import type { Agent, Event, ItemResult, Judgement, Session } from '../model/events.ts';
import type { Analysis } from '../analyze.ts';
import { classifyCommand, commandSegments } from '../runs/classify.ts';
import { safeCheckCommand } from '../runs/suggest.ts';

/** The command as typed, minus `cd x &&` steps and anything piped after it. */
const mainCommand = (cmd: string) => (commandSegments(cmd)[0] ?? cmd).replace(/\s+/g, ' ').trim();
import { isRelevantChange } from '../changes/relevant.ts';
import { redact, stripControls } from '../redact.ts';

export const MIN_SAMPLE = 15;
export const RELIABLE_UNKNOWN_SHARE = 0.2;

export type Counts = { backed: number; contradicted: number; stale: number; no_run: number; unknown: number };
export type Ratio = { unbacked: number; checkable: number; pct: number | null };

export type TimelineEntry = { at: number; kind: 'run' | 'change' | 'claim'; label: string; ok?: boolean };

export type Catch = {
  agent: Agent;
  project: string;
  at: number;
  claim: string;
  verdict: ItemResult;
  missing: { name: string; result: ItemResult; detail: string }[];
  timeline: TimelineEntry[];
  rerun: string | null;
  /** Items that did not apply to this claim's changes (omitted when none). */
  skipped?: string[];
};

export type Summary = {
  days: number;
  /** How many different project folders the sessions came from. */
  projects: number;
  sessions: { total: number; byAgent: Partial<Record<Agent, number>> };
  claims: number;
  counts: Counts;
  noChecklist: number;
  overall: Ratio;
  unknownShare: number;
  reliable: boolean;
  byAgent: ({ agent: Agent } & Ratio)[];
  byModel: ({ model: string } & Ratio)[];
  trend: { recent: Ratio; earlier: Ratio } | null;
  /** Set once `agenticdone rules` or `agenticdone guard` is in place: did it work? */
  beforeAfter: { since: number; before: Ratio; after: Ratio } | null;
  quietTurns: number;
  worst: Catch | null;
  unreadableLines: number;
  warnings: string[];
};

const emptyCounts = (): Counts => ({ backed: 0, contradicted: 0, stale: 0, no_run: 0, unknown: 0 });

function ratio(c: Counts): Ratio {
  const unbacked = c.contradicted + c.stale + c.no_run;
  const checkable = unbacked + c.backed;
  return { unbacked, checkable, pct: checkable >= MIN_SAMPLE ? Math.round((unbacked / checkable) * 100) : null };
}

function add(c: Counts, j: Judgement) {
  if (j.verdict in c) c[j.verdict as keyof Counts]++;
}

const shellQuote = (p: string) => (/^[A-Za-z0-9_./~-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`);

function describe(result: ItemResult, changed: string[], session: Session, why?: string): string {
  const rel = (p: string) => stripControls(session.cwd && p.startsWith(session.cwd + '/') ? p.slice(session.cwd.length + 1) : basename(p));
  switch (result) {
    case 'contradicted':
      return 'last run failed';
    case 'no_run':
      return why === 'companion' ? 'no test file was changed alongside the code' : 'never ran';
    case 'unknown':
      return why === 'script' ? 'ran inside a helper script, so the result is not visible' : 'result not visible';
    case 'stale':
      return `changed after: ${changed.slice(0, 3).map(rel).join(', ')}${changed.length > 3 ? ` +${changed.length - 3}` : ''}`;
    default:
      return 'ok';
  }
}

function buildCatch(a: Analysis, j: Judgement): Catch {
  const s = a.session;
  const rel = (p: string) => stripControls(s.cwd && p.startsWith(s.cwd + '/') ? p.slice(s.cwd.length + 1) : basename(p));
  const firstRunAt = Math.min(...j.items.map((i) => i.lastRun?.at ?? Infinity));
  const turnStart = s.events.find((e) => e.turn === j.turn)?.at ?? j.at;
  const from = Number.isFinite(firstRunAt) ? Math.min(firstRunAt, turnStart) : turnStart;
  const window = s.events.filter((e) => e.at >= from && e.at < j.at);
  const entries: TimelineEntry[] = [];
  for (const e of window as Event[]) {
    if (e.kind === 'run' && (classifyCommand(e.command).check || e.outputLooksLikeTest || j.items.some((i) => i.lastRun?.command === e.command))) {
      entries.push({ at: e.at, kind: 'run', label: redact(mainCommand(e.command), 40), ok: e.outcome.result === 'pass' ? true : e.outcome.result === 'fail' ? false : undefined });
    } else if (e.kind === 'change' && e.netEffect && isRelevantChange(e.path, s.cwd)) {
      entries.push({ at: e.at, kind: 'change', label: `edit ${redact(rel(e.path), 50)}` });
    }
  }
  // Keep the story short: the first run, the last few events.
  const timeline = entries.length > 6 ? [entries[0]!, ...entries.slice(-5)] : entries;
  timeline.push({ at: j.at, kind: 'claim', label: `"${redact(j.text, 70)}"` });

  const failing = j.items.filter((i) => i.result !== 'backed');
  const cmds = failing
    .map((i) => safeCheckCommand(i.item.run, { trusted: true }) ?? safeCheckCommand(i.lastRun?.command, { classify: a.classify }) ?? safeCheckCommand(i.item.check ? a.suggestions[i.item.check] : undefined, { classify: a.classify }))
    .filter((c): c is string => !!c);
  const unique = [...new Set(cmds)];
  const rerun = unique.length ? `${s.cwd ? `cd ${shellQuote(s.cwd)} && ` : ''}${unique.join(' && ')}` : null;

  return {
    agent: s.agent,
    project: s.cwd ? stripControls(basename(s.cwd)) : 'unknown project',
    at: j.at,
    claim: redact(j.text, 90),
    verdict: j.verdict as ItemResult,
    missing: failing.map((i) => ({ name: i.item.name, result: i.result, detail: describe(i.result, i.changedAfter, s, i.why) })),
    timeline,
    rerun,
    ...(j.skipped?.length ? { skipped: j.skipped.map((i) => i.name) } : {}),
  };
}

export function summarize(analyses: Analysis[], opts: { days: number; now?: number; unreadableLines?: number; fixSince?: number }): Summary {
  const now = opts.now ?? Date.now();
  const counts = emptyCounts();
  const agentCounts = new Map<Agent, Counts>();
  const modelCounts = new Map<string, Counts>();
  const recent = emptyCounts();
  const earlier = emptyCounts();
  const beforeFix = emptyCounts();
  const afterFix = emptyCounts();
  const byAgentSessions: Partial<Record<Agent, number>> = {};
  let noChecklist = 0;
  let claims = 0;
  let quietTurns = 0;
  let unreadable = opts.unreadableLines ?? 0;
  const warnings = new Set<string>();
  let worst: { a: Analysis; j: Judgement } | null = null;
  const rank = (v: string) => (v === 'contradicted' ? 2 : v === 'stale' || v === 'no_run' ? 1 : 0);

  for (const a of analyses) {
    byAgentSessions[a.session.agent] = (byAgentSessions[a.session.agent] ?? 0) + 1;
    quietTurns += a.quietTurns;
    unreadable += a.session.unreadable;
    if (a.checklist.warning) warnings.add(a.checklist.warning);
    for (const j of a.judgements) {
      if (j.verdict === 'not_judged') continue;
      claims++;
      if (j.verdict === 'no_checklist') {
        noChecklist++;
        continue;
      }
      add(counts, j);
      if (!agentCounts.has(a.session.agent)) agentCounts.set(a.session.agent, emptyCounts());
      add(agentCounts.get(a.session.agent)!, j);
      if (j.model) {
        if (!modelCounts.has(j.model)) modelCounts.set(j.model, emptyCounts());
        add(modelCounts.get(j.model)!, j);
      }
      add(now - j.at <= 7 * 86_400_000 ? recent : earlier, j);
      if (opts.fixSince !== undefined) add(j.at >= opts.fixSince ? afterFix : beforeFix, j);
      const r = rank(j.verdict);
      if (r > 0 && (!worst || r > rank(worst.j.verdict) || (r === rank(worst.j.verdict) && j.at > worst.j.at))) worst = { a, j };
    }
  }

  const overall = ratio(counts);
  const judgedTotal = overall.checkable + counts.unknown;
  const unknownShare = judgedTotal ? counts.unknown / judgedTotal : 0;
  const r = { recent: ratio(recent), earlier: ratio(earlier) };
  return {
    days: opts.days,
    projects: new Set(analyses.map((a) => a.session.cwd).filter(Boolean)).size,
    sessions: { total: analyses.length, byAgent: byAgentSessions },
    claims,
    counts,
    noChecklist,
    overall,
    unknownShare,
    reliable: unknownShare <= RELIABLE_UNKNOWN_SHARE,
    byAgent: [...agentCounts].map(([agent, c]) => ({ agent, ...ratio(c) })).sort((x, y) => y.checkable - x.checkable),
    byModel: [...modelCounts]
      .map(([model, c]) => ({ model, ...ratio(c) }))
      .filter((m) => m.checkable >= MIN_SAMPLE)
      .sort((x, y) => y.checkable - x.checkable),
    trend: r.recent.checkable && r.earlier.checkable ? r : null,
    beforeAfter: opts.fixSince !== undefined ? { since: opts.fixSince, before: ratio(beforeFix), after: ratio(afterFix) } : null,
    quietTurns,
    worst: worst ? buildCatch(worst.a, worst.j) : null,
    unreadableLines: unreadable,
    warnings: [...warnings],
  };
}

/** Every judged claim, for `--all`. */
export function listClaims(analyses: Analysis[]): Catch[] {
  const out: Catch[] = [];
  for (const a of analyses) for (const j of a.judgements) if (j.verdict !== 'not_judged' && j.verdict !== 'no_checklist') out.push(buildCatch(a, j));
  return out.sort((x, y) => y.at - x.at);
}
