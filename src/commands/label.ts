// `agenticdone label`: step through your own verdicts and mark them right or wrong, offline. Answers stay
// in ~/.agenticdone/labels.jsonl (ids and verdicts only, no text). `--summary` prints counts you can
// choose to share: that is how accuracy gets measured across several people without telemetry.

import { createHash } from 'node:crypto';
import { listClaims } from '../report/summarize.ts';
import type { Catch } from '../report/summarize.ts';
import { renderCatch } from '../report/terminal.ts';
import { appendLine, readLines } from '../state.ts';
import { collect, useColor } from './report.ts';
import { EXIT } from '../cli/io.ts';
import type { IO } from '../cli/io.ts';

type Label = { id: string; verdict: string; answer: 'right' | 'wrong' | 'unsure'; at: number };

const idOf = (c: Catch) => createHash('sha256').update(`${c.agent}|${c.project}|${c.at}|${c.verdict}`).digest('hex').slice(0, 16);

const TARGET_PCT = 90;
const MIN_DECIDED = 10; // fewer answers than this say little about precision
const FLAGGED = ['contradicted', 'stale', 'no_run'];
const WORDS: Record<string, string> = { contradicted: 'contradicted', stale: 'unverified (code changed after)', no_run: 'unverified (never ran)', unknown: 'could not check', backed: 'backed' };

function rowsOf(labels: Label[]) {
  const latest = new Map<string, Label>();
  for (const l of labels) latest.set(l.id, l);
  const by = new Map<string, { right: number; wrong: number; unsure: number }>();
  for (const l of latest.values()) {
    if (!by.has(l.verdict)) by.set(l.verdict, { right: 0, wrong: 0, unsure: 0 });
    by.get(l.verdict)![l.answer]++;
  }
  const rows = [...by].map(([verdict, c]) => {
    const decided = c.right + c.wrong;
    return { verdict, ...c, precision_pct: decided ? Math.round((c.right / decided) * 100) : null };
  });
  return { labelled: latest.size, rows };
}

export function labelSummary(labels: Label[], json = false): string {
  const { labelled, rows } = rowsOf(labels);
  if (json) return JSON.stringify({ labelled, by_verdict: rows }, null, 2) + '\n';
  const out = [`You have marked ${labelled} verdicts.`, ''];
  for (const r of rows) {
    const decided = r.right + r.wrong;
    const share = r.precision_pct === null ? 'no right/wrong answers yet' : `${r.precision_pct}% right (${r.right} of ${decided})`;
    out.push(`  ${(WORDS[r.verdict] ?? r.verdict).padEnd(34)} ${share}${r.unsure ? `, ${r.unsure} unsure` : ''}`);
  }
  const flagged = rows.filter((r) => FLAGGED.includes(r.verdict));
  const right = flagged.reduce((n, r) => n + r.right, 0);
  const decided = flagged.reduce((n, r) => n + r.right + r.wrong, 0);
  out.push('');
  if (decided < MIN_DECIDED) {
    out.push(`Mark at least ${MIN_DECIDED} flagged verdicts (right or wrong, not skipped) to see whether agenticdone meets its ${TARGET_PCT}% target. You are at ${decided}.`);
  } else {
    const pct = Math.round((right / decided) * 100);
    out.push(`Flagged verdicts overall: ${pct}% right (${right} of ${decided}). Target: ${TARGET_PCT}%. ${pct >= TARGET_PCT ? 'Met.' : 'Not met yet: the verdicts you marked wrong are the ones to fix.'}`);
  }
  return out.join('\n') + '\n';
}

export async function runLabel(io: IO, flags: { summary?: boolean; json?: boolean; sample?: number; days?: number }): Promise<number> {
  const existing = readLines<Label>(io.home, 'labels.jsonl');
  if (flags.summary) {
    io.stdout(existing.length ? labelSummary(existing, flags.json) : `No labels yet. Run "agenticdone label" to start.\n`);
    return EXIT.ok;
  }
  const done = new Set(existing.map((l) => l.id));
  const { analyses } = collect(io, { days: flags.days ?? 90 });
  const order = (v: string) => (v === 'backed' ? 1 : 0); // judge the flagged ones first, then some backed ones
  const todo = listClaims(analyses)
    .filter((c) => !done.has(idOf(c)))
    .sort((a, b) => order(a.verdict) - order(b.verdict))
    .slice(0, flags.sample ?? 20);
  if (!todo.length) {
    io.stdout(`Nothing new to label. Your answers so far:\n${labelSummary(existing)}`);
    return EXIT.ok;
  }
  io.stdout(`agenticdone label: ${todo.length} verdicts to check. For each, is agenticdone's verdict right?\nAnswers stay on this computer. Press q to stop at any time.\n\n`);
  let n = 0;
  for (const c of todo) {
    n++;
    io.stdout(renderCatch(c, { color: useColor(io), home: io.home }, `${n}/${todo.length} · agenticdone says: ${c.verdict.replace('_', ' ')}`).join('\n') + '\n');
    let answer: Label['answer'] | null = null;
    while (!answer) {
      const a = (await io.ask('  Right? [r]ight  [w]rong  [s]kip/unsure  [q]uit > ')).trim().toLowerCase();
      if (a === 'q') {
        io.stdout(`\nSaved. Summary you can share (counts only):\n${labelSummary(readLines<Label>(io.home, 'labels.jsonl'))}`);
        return EXIT.ok;
      }
      answer = a === 'r' ? 'right' : a === 'w' ? 'wrong' : a === 's' ? 'unsure' : null;
    }
    appendLine(io.home, 'labels.jsonl', { id: idOf(c), verdict: c.verdict, answer, at: io.now() } satisfies Label);
    io.stdout('\n');
  }
  io.stdout(`Done, thank you. Summary you can share (counts only):\n${labelSummary(readLines<Label>(io.home, 'labels.jsonl'))}`);
  return EXIT.ok;
}
