import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeProgress, renderPlain, renderBar } from '../src/progress.ts';
import { judgeSession } from '../src/verdict/engine.ts';
import { analyzeSession } from '../src/analyze.ts';
import { buildReason } from '../src/commands/guard.ts';
import { summarize, listClaims } from '../src/report/summarize.ts';
import { renderTerminal } from '../src/report/terminal.ts';
import type { ChecklistItem, Event, Session } from '../src/model/events.ts';

const CWD = '/code/api';
let t = 0;
const ev = {
  run: (command: string): Event => ({ kind: 'run', at: ++t, turn: 1, command, outcome: { result: 'pass', source: 'exit' } }),
  edit: (path: string): Event => ({ kind: 'change', at: ++t, turn: 1, path: `${CWD}/${path}`, netEffect: true, source: 'edit_tool' }),
  say: (text: string): Event => ({ kind: 'final_message', at: ++t, turn: 1, text }),
};
const session = (...events: Event[]): Session => ({ agent: 'claude-code', id: 's', file: '/x', cwd: CWD, startedAt: 0, unreadable: 0, events });
const tests: ChecklistItem = { name: 'tests', check: 'test' };
const migrations: ChecklistItem = { name: 'migrations', run: 'npm run check:migrations', when: { changed: ['db/**'] } };
const companion: ChecklistItem = { name: 'tests accompany code', also: 'test-file-changed', when: { changed: ['src/**'] } };

test('the status bar counts only the items that apply', () => {
  const s = session(ev.edit('src/a.ts'), ev.run('npm test'));
  const p = computeProgress(s, [tests, migrations], judgeSession(s, [tests, migrations]));
  assert.equal(p.total, 1);
  assert.equal(p.percent, 100);
  assert.equal(p.stage, 'ready');
});

test('percent is backed over applicable items when some are skipped', () => {
  const s = session(ev.edit('src/a.ts'), ev.run('npm test'));
  const both: ChecklistItem = { name: 'typecheck', check: 'typecheck' };
  const p = computeProgress(s, [tests, both, migrations], judgeSession(s, [tests, both, migrations]));
  assert.equal(p.total, 2);
  assert.equal(p.backed, 1);
  assert.equal(p.percent, 50);
});

test('when no item applies yet the bar says so in words, never 0% or 0/0', () => {
  const s = session(ev.edit('src/a.ts'));
  const p = computeProgress(s, [migrations], judgeSession(s, [migrations]));
  assert.equal(p.percent, null);
  const plain = renderPlain(p);
  assert.match(plain, /no checks apply/i);
  assert.doesNotMatch(plain, /0%|0\/0/);
  const colour = renderBar(p, true);
  assert.match(colour, /no checks apply/i);
  assert.doesNotMatch(colour, /0%|0\/0/);
});

test('the guard explains a missing companion change in words, not as a command that never ran', () => {
  const s = session(ev.edit('src/a.ts'), ev.run('npm test'), ev.say('All done.'));
  const a = analyzeSession(s);
  const j = judgeSession(s, [tests, companion]).at(-1)!;
  const reason = buildReason(j, { ...a, session: s });
  assert.match(reason, /no test file was changed alongside the code/);
  assert.doesNotMatch(reason, /never ran/);
});

test('a companion-only miss gives an exact, non-blank instruction', () => {
  const s = session(ev.edit('src/a.ts'), ev.run('npm test'), ev.say('All done.'));
  const a = analyzeSession(s);
  const j = judgeSession(s, [tests, companion]).at(-1)!;
  assert.equal(
    buildReason(j, { ...a, session: s }),
    "agenticdone: you said that the work is done, but no test file was changed alongside the code. This project's definition of done needs these checks to pass after the last change. Add or update a test file for the code you changed, then report what you did. If you cannot do that, say so instead of claiming success. Do not change or skip tests to make them pass.",
  );
});

test('a miss with both a command and a companion asks for both', () => {
  const s = session(ev.edit('src/a.ts'), ev.say('All done.'));
  const a = analyzeSession(s);
  const j = judgeSession(s, [tests, companion]).at(-1)!;
  const reason = buildReason(j, { ...a, session: s });
  assert.match(reason, /Run `[^`]+` now and report the real result\./);
  assert.match(reason, /Also add or update a test file for the code you changed\./);
});

test('--all shows "not needed" items, the normal report does not', () => {
  const s = session(ev.edit('src/a.ts'), ev.run('npm test'), ev.say('All done.'));
  const a = { ...analyzeSession(s), judgements: judgeSession(s, [tests, migrations]) };
  const sum = summarize([a], { days: 30, now: 100 });
  const normal = renderTerminal(sum, { color: false });
  const all = renderTerminal(sum, { color: false, all: listClaims([a]) });
  assert.doesNotMatch(normal, /Not needed/);
  assert.match(all, /Not needed \(no matching change\): migrations/);
});

test('--json output omits the skipped key unless something was skipped', () => {
  const s = session(ev.edit('src/a.ts'), ev.run('npm test'), ev.say('All done.'));
  const noWhen = { ...analyzeSession(s), judgements: judgeSession(s, [tests]) };
  assert.doesNotMatch(JSON.stringify(listClaims([noWhen])), /skipped/);
  const withWhen = { ...analyzeSession(s), judgements: judgeSession(s, [tests, migrations]) };
  assert.deepEqual(listClaims([withWhen])[0]!.skipped, ['migrations']);
  assert.equal('skipped' in listClaims([noWhen])[0]!, false);
});

test('the report words a missing companion change plainly', () => {
  const s = session(ev.edit('src/a.ts'), ev.run('npm test'), ev.say('All done.'));
  const a = { ...analyzeSession(s), judgements: judgeSession(s, [tests, companion]) };
  const out = renderTerminal(summarize([a], { days: 30, now: 100 }), { color: false });
  assert.match(out, /tests accompany code \(no test file was changed alongside the code\)/);
});
