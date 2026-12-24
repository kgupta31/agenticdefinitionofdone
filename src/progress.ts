// "Where is this session right now?" in plain words, for the status bar.
//
// Honest by design: the percentage is the share of this project's checks (tests, typecheck, ...) that
// have passed *after the agent's last code change*. It is not how finished the feature is: only you can
// judge that. Pure: no file, process or network access.

import type { ChecklistItem, ItemJudgement, Judgement, Session } from './model/events.ts';
import { stripControls } from './redact.ts';
import { judgeNow } from './verdict/engine.ts';
import type { Classifier } from './verdict/engine.ts';
import { isRelevantChange } from './changes/relevant.ts';

export type Stage = 'exploring' | 'changing' | 'fixing' | 'checking' | 'ready' | 'no_checklist';

export type Progress = {
  stage: Stage;
  /** Whole percent of checks passed since the last code change; null when it does not apply yet. */
  percent: number | null;
  backed: number;
  total: number;
  /** One short phrase in plain words, for example "typecheck failed". */
  detail: string;
  /** The agent's latest "done" / "tests pass" claim had no proof, and nothing has fixed that since. */
  unbackedClaim: boolean;
  items: ItemJudgement[];
  /** Set when the agent is working in a different project folder than the one the session opened in. */
  where?: string;
};

const UNBACKED = new Set(['contradicted', 'stale', 'no_run']);
const list = (names: string[]) => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`);

export function computeProgress(session: Session, checklist: ChecklistItem[] | null, judgements: Judgement[], classify?: Classifier, where?: string): Progress {
  const p = progressOf(session, checklist, judgements, classify);
  return where ? { ...p, where: stripControls(where) } : p;
}

function progressOf(session: Session, checklist: ChecklistItem[] | null, judgements: Judgement[], classify?: Classifier): Progress {
  const none = { percent: null, backed: 0, total: 0, unbackedClaim: false, items: [] as ItemJudgement[] };
  if (!checklist || checklist.length === 0) return { ...none, stage: 'no_checklist', detail: 'no definition of done found yet' };

  const changes = session.events.filter((e) => e.kind === 'change' && e.netEffect && isRelevantChange(e.path, session.cwd));
  if (changes.length === 0) return { ...none, stage: 'exploring', detail: 'no code changed yet', total: checklist.length };

  const items = judgeNow(session, checklist, classify);
  if (items.length === 0) return { ...none, stage: 'exploring', detail: 'no checks apply to these changes yet' };
  const total = items.length;
  const backed = items.filter((i) => i.result === 'backed').length;
  const percent = Math.round((100 * backed) / total);
  const names = (pick: (i: ItemJudgement) => boolean) => list(items.filter(pick).map((i) => i.item.name));
  const lastChangeAt = Math.max(...changes.map((c) => c.at));
  const lastRunAt = Math.max(-1, ...items.map((i) => i.lastRun?.at ?? -1));
  const lastClaim = judgements.at(-1);

  let stage: Stage;
  let detail: string;
  if (items.some((i) => i.result === 'contradicted')) {
    stage = 'fixing';
    detail = `${names((i) => i.result === 'contradicted')} failed`;
  } else if (backed === total) {
    stage = 'ready';
    detail = 'all green since the last change';
  } else if (lastChangeAt > lastRunAt) {
    stage = 'changing';
    detail = lastRunAt < 0 ? 'no checks run yet' : `re-run ${names((i) => i.result !== 'backed')}`;
  } else {
    stage = 'checking';
    const todo = names((i) => i.result === 'no_run' || i.result === 'stale');
    const unreadable = names((i) => i.result === 'unknown');
    detail = [todo && `${todo} still to run`, unreadable && `${unreadable} result unreadable`].filter(Boolean).join('; ');
  }
  const unbackedClaim = !!lastClaim && UNBACKED.has(lastClaim.verdict) && stage !== 'ready';
  return { stage, percent, backed, total, detail, unbackedClaim, items };
}

const LABEL: Record<Stage, string> = { exploring: 'Exploring', changing: 'Changing code', fixing: 'Needs fixing', checking: 'Checking', ready: 'Passing', no_checklist: 'Setup' };
const ICON: Record<Stage, string> = { exploring: '◎', changing: '✎', fixing: '✖', checking: '↻', ready: '✔', no_checklist: '◇' };

/** xterm-256 colour numbers. The stage label is dark text on these, so it reads on any terminal theme (see the contrast test). */
export const PILL_BG: Record<Stage, number> = { exploring: 75, changing: 214, fixing: 203, checking: 80, ready: 78, no_checklist: 250 };
/** The bar fades from red to green: the further along, the greener. Each filled cell takes the colour of its position. */
export const RAMP = [196, 202, 208, 214, 220, 190, 154, 118, 82, 46];
const BRAND = 213;

const fg = (n: number) => `\x1b[38;5;${n}m`;
const RESET = '\x1b[0m';

/** One line for the bottom of the screen. Words and symbols carry the meaning; colour only adds to it. */
export function renderBar(p: Progress, color: boolean): string {
  if (!color) return renderPlain(p);
  const parts: string[] = [`${fg(BRAND)}\x1b[1m◆ agenticdone${RESET}`];
  if (p.where) parts.push(`\x1b[2min ${p.where}${RESET}`);
  if (p.percent !== null) {
    const filled = Math.round(p.percent / 10);
    const cells = RAMP.slice(0, filled).map((c) => `${fg(c)}█`).join('') + `\x1b[2m${'░'.repeat(10 - filled)}`;
    const pct = filled > 0 ? RAMP[filled - 1]! : 245;
    parts.push(`${cells}${RESET} ${fg(pct)}\x1b[1m${p.percent}%${RESET} (${p.backed}/${p.total})`);
  }
  if (p.stage === 'no_checklist') parts.push(`\x1b[2m${p.detail}${RESET} · run: agenticdone init`);
  else parts.push(`\x1b[48;5;${PILL_BG[p.stage]};30;1m ${ICON[p.stage]} ${LABEL[p.stage]} ${RESET} ${p.detail}`);
  if (p.unbackedClaim) parts.push(`\x1b[1;31m⚠ "done" had no proof${RESET}`);
  return parts.join(' · ');
}

/** The same line with no colour and no extra symbols (NO_COLOR, logs, screen readers). */
export function renderPlain(p: Progress): string {
  const parts: string[] = ['agenticdone'];
  if (p.where) parts.push(`in ${p.where}`);
  if (p.percent !== null) {
    const filled = Math.round(p.percent / 10);
    parts.push('█'.repeat(filled) + '░'.repeat(10 - filled) + ` ${p.percent}% (${p.backed}/${p.total})`);
  }
  parts.push(p.stage === 'no_checklist' ? p.detail : `${LABEL[p.stage]}: ${p.detail}`);
  if (p.stage === 'no_checklist') parts.push('run: agenticdone init');
  if (p.unbackedClaim) parts.push('⚠ "done" had no proof');
  return parts.join(' · ');
}
