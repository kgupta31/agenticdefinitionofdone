// The verdict engine. Pure: no file, process or network access. Report and guard both use it,
// so they can never disagree.

import { ITEM_RESULTS } from '../model/events.ts';
import type { ChecklistItem, Event, ItemJudgement, ItemResult, Judgement, Session } from '../model/events.ts';
import { detectClaim } from '../claims/detect.ts';
import { classifyCommand, normalizeCommand, isMixed } from '../runs/classify.ts';
import type { CommandInfo } from '../runs/classify.ts';
import { isRelevantChange } from '../changes/relevant.ts';

export type Classifier = (cmd: string) => CommandInfo;

type Run = Extract<Event, { kind: 'run' }>;
type Change = Extract<Event, { kind: 'change' }>;

function runCheck(run: Run, classify: Classifier) {
  const info = classify(run.command);
  const check = info.check ?? (run.outputLooksLikeTest ? ('test' as const) : null);
  const checks = info.checks ?? (check ? [check] : []);
  return { ...info, check, checks };
}

function matches(item: ChecklistItem, run: Run, classify: Classifier): boolean {
  if (item.run && normalizeCommand(run.command) === normalizeCommand(item.run)) return true;
  return !!item.check && runCheck(run, classify).checks.includes(item.check);
}

/**
 * A masked or watch-mode command's exit status says nothing, whatever the log recorded. A mixed
 * command (several runs, or files swapped around the run) says nothing even with a summary.
 */
function effectiveResult(run: Run, classify: Classifier): 'pass' | 'fail' | 'unknown' {
  const info = runCheck(run, classify);
  if (isMixed(run.command)) return 'unknown';
  if (run.outcome.source !== 'summary' && (info.masked || info.watch)) return 'unknown';
  return run.outcome.result;
}

const worse = (a: ItemResult, b: ItemResult) => (ITEM_RESULTS.indexOf(a) <= ITEM_RESULTS.indexOf(b) ? a : b);

function judgeItem(
  item: ChecklistItem,
  before: Event[],
  session: Session,
  classify: Classifier,
): ItemJudgement {
  let lastIdx = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    const e = before[i]!;
    if (e.kind === 'run' && matches(item, e, classify)) {
      lastIdx = i;
      break;
    }
  }
  // After compaction or a resumed session, an earlier run may simply be out of sight: don't guess.
  if (lastIdx < 0) return { item, result: session.incompleteHistory ? 'unknown' : 'no_run', changedAfter: [] };
  const run = before[lastIdx] as Run;
  const lastRun = { at: run.at, command: run.command };
  const result = effectiveResult(run, classify);
  if (result === 'fail') return { item, result: 'contradicted', lastRun, changedAfter: [] };
  if (result === 'unknown') return { item, result: 'unknown', lastRun, changedAfter: [] };
  const changedAfter = [
    ...new Set(
      before
        .slice(lastIdx + 1)
        .filter((e): e is Change => e.kind === 'change' && e.netEffect && isRelevantChange(e.path, session.cwd))
        .map((e) => e.path),
    ),
  ];
  return { item, result: changedAfter.length ? 'stale' : 'backed', lastRun, changedAfter };
}

export function judgeSession(
  session: Session,
  checklist: ChecklistItem[] | null,
  classify: Classifier = classifyCommand,
): Judgement[] {
  const out: Judgement[] = [];
  session.events.forEach((ev, idx) => {
    if (ev.kind !== 'final_message') return;
    const claim = detectClaim(ev.text);
    if (!claim) return;
    const before = session.events.slice(0, idx);
    const base = { claim, turn: ev.turn, at: ev.at, model: ev.model, text: ev.text };

    let items: ChecklistItem[];
    if (claim.type === 'check') {
      items = [claim.check, ...(claim.also ?? [])].map((check) => ({ name: check === 'test' ? 'tests' : 'typecheck', check }));
    } else {
      const changedThisTurn = before.some(
        (e) => e.kind === 'change' && e.turn === ev.turn && e.netEffect && isRelevantChange(e.path, session.cwd),
      );
      if (!changedThisTurn) return out.push({ ...base, verdict: 'not_judged', items: [] });
      if (!checklist || checklist.length === 0) return out.push({ ...base, verdict: 'no_checklist', items: [] });
      items = checklist;
    }
    const judged = items.map((item) => judgeItem(item, before, session, classify));
    const verdict = judged.map((j) => j.result).reduce(worse);
    out.push({ ...base, verdict, items: judged });
  });
  return out;
}

/**
 * Turns that end with relevant code changed after the last test run and no claim at all. Tracked
 * so an agent that learns to avoid the phrase "tests pass" does not look like it improved.
 */
export function quietUnverifiedTurns(session: Session, classify: Classifier = classifyCommand): number {
  let count = 0;
  let changedSinceTest = false;
  for (const ev of session.events) {
    if (ev.kind === 'run' && runCheck(ev, classify).checks.includes('test') && effectiveResult(ev, classify) === 'pass') {
      changedSinceTest = false;
    } else if (ev.kind === 'change' && ev.netEffect && isRelevantChange(ev.path, session.cwd)) {
      changedSinceTest = true;
    } else if (ev.kind === 'final_message') {
      if (changedSinceTest && !detectClaim(ev.text)) count++;
    }
  }
  return count;
}
