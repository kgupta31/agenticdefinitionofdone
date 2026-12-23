import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readClaudeCode } from '../../src/readers/claude-code.ts';
import { readCodex } from '../../src/readers/codex.ts';
import { analyzeSession } from '../../src/analyze.ts';
import { summarize, MIN_SAMPLE } from '../../src/report/summarize.ts';
import { renderTerminal } from '../../src/report/terminal.ts';
import { renderCounts, renderJson } from '../../src/report/json.ts';
import type { Session } from '../../src/model/events.ts';

const fx = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));
const cc = (n: string) => readClaudeCode(readFileSync(fx(`claude-code/${n}`), 'utf8').split('\n'), fx(`claude-code/${n}`));
const cx = (n: string) => readCodex(readFileSync(fx(`codex/${n}`), 'utf8').split('\n'), fx(`codex/${n}`));

const NOW = Date.parse('2026-12-20T00:00:00Z');
const all = () =>
  [cc('stale.jsonl'), cc('split-message.jsonl'), cc('background.jsonl'), cc('exit-code.jsonl'), cc('bash-edit-diff.jsonl'), cc('noise.jsonl'), cx('stale.jsonl'), cx('failed.jsonl'), cx('running-then-exit.jsonl'), cx('noise.jsonl')].map((s) =>
    analyzeSession(s),
  );

test('summary counts every fixture verdict correctly', () => {
  const s = summarize(all(), { days: 30, now: NOW });
  assert.equal(s.sessions.total, 10);
  assert.deepEqual(s.counts, { backed: 2, contradicted: 2, stale: 3, no_run: 0, unknown: 1 });
  assert.equal(s.claims, 8); // noise "Done!" is not judged (docs-only turn)
  assert.deepEqual([s.overall.unbacked, s.overall.checkable, s.overall.pct], [5, 7, null]); // under 15 → no %
  assert.equal(s.unreadableLines, 4);
  assert.equal(s.worst?.verdict, 'contradicted');
});

test('percentages appear only from the minimum sample size', () => {
  const sessions: Session[] = [];
  for (let i = 0; i < MIN_SAMPLE; i++) sessions.push(cc('stale.jsonl'));
  const s = summarize(sessions.map((x) => analyzeSession(x)), { days: 30, now: NOW });
  assert.equal(s.overall.pct, 100);
});

test('terminal report reads plainly (golden, no colour)', () => {
  const s = summarize(all(), { days: 30, now: NOW });
  const out = renderTerminal(s, { color: false, tz: 'UTC', home: '/home/dev' });
  assert.match(out, /checked 10 agent sessions from the last 30 days/);
  assert.match(out, /Claude Code 6 · Codex 4/);
  assert.match(out, /said "done" or that checks pass 8 times/);
  assert.match(out, /✔ {2}2 {2}backed/);
  assert.match(out, /✖ {2}2 {2}contradicted/);
  assert.match(out, /✖ {2}3 {2}unverified {7}code changed after a check passed \(3\)/);
  assert.match(out, /\? {2}1 {2}could not check/);
  assert.match(out, /Unverified or contradicted: 5 of 7 checkable claims\n/);
  assert.match(out, /percentages appear from 15 claims up/);
  assert.match(out, /Worst catch · /);
  assert.match(out, /Re-run now: {2}cd ~\/code\/\w+ && /);
  assert.ok(!out.includes('\x1b['), 'no colour codes when colour is off');
  assert.match(out, /agenticdone guard/);
});

test('colour codes appear only when asked', () => {
  const out = renderTerminal(summarize(all(), { days: 30, now: NOW }), { color: true, tz: 'UTC' });
  assert.ok(out.includes('\x1b[32m✔'));
});

test('--counts output has numbers only: no paths, projects, commands or claim text', () => {
  const out = renderCounts(summarize(all(), { days: 30, now: NOW }));
  for (const banned of ['/home/dev', 'api', 'npm', 'pytest', 'tests pass', 'model-a', 'billing']) {
    assert.ok(!out.includes(banned), `counts output leaked "${banned}"`);
  }
  const parsed = JSON.parse(out);
  assert.equal(parsed.contradicted, 2);
});

test('--json is complete and versioned', () => {
  const parsed = JSON.parse(renderJson(summarize(all(), { days: 30, now: NOW })));
  assert.equal(parsed.schema, 1);
  assert.equal(parsed.counts.stale, 3);
  assert.ok(Array.isArray(parsed.worst.timeline));
});

test('no claims → a friendly empty report', () => {
  const out = renderTerminal(summarize([analyzeSession(cx('noise.jsonl'))], { days: 30, now: NOW }), { color: false });
  assert.match(out, /No "done" or "tests pass" claims found/);
});
