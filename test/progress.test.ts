import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeProgress, renderBar, renderPlain, PILL_BG, RAMP } from '../src/progress.ts';
import { judgeSession } from '../src/verdict/engine.ts';
import type { ChecklistItem, Event, Outcome, Session } from '../src/model/events.ts';

class B {
  events: Event[] = [];
  private t = 0;
  run(command: string, result: Outcome['result'] = 'pass') {
    this.events.push({ kind: 'run', at: ++this.t, turn: 1, command, outcome: { result, source: 'exit' } });
    return this;
  }
  edit(path = '/code/api/src/app.ts') {
    this.events.push({ kind: 'change', at: ++this.t, turn: 1, path, netEffect: true, source: 'edit_tool' });
    return this;
  }
  say(text: string) {
    this.events.push({ kind: 'final_message', at: ++this.t, turn: 1, text });
    return this;
  }
}
const sess = (b: B): Session => ({ agent: 'claude-code', id: 's', file: '/x.jsonl', cwd: '/code/api', startedAt: 0, events: b.events, unreadable: 0 });
const tests: ChecklistItem = { name: 'tests', check: 'test' };
const types: ChecklistItem = { name: 'typecheck', check: 'typecheck' };
const both = [tests, types];
const progress = (b: B, items: ChecklistItem[] | null = both) => {
  const s = sess(b);
  return computeProgress(s, items, judgeSession(s, items));
};

test('no definition of done found → says so, no percentage', () => {
  const p = progress(new B().edit(), null);
  assert.equal(p.stage, 'no_checklist');
  assert.equal(p.percent, null);
});

test('nothing changed yet → exploring, no percentage', () => {
  const p = progress(new B().run('git status'));
  assert.equal(p.stage, 'exploring');
  assert.equal(p.percent, null);
  assert.match(p.detail, /no code changed/);
});

test('code changed, no checks run → changing code at 0%', () => {
  const p = progress(new B().edit());
  assert.deepEqual([p.stage, p.percent, p.detail], ['changing', 0, 'no checks run yet']);
});

test('one of two checks passed after the last change → checking at 50%, names what is left', () => {
  const p = progress(new B().edit().run('npm test'));
  assert.deepEqual([p.stage, p.percent, p.backed, p.total], ['checking', 50, 1, 2]);
  assert.match(p.detail, /typecheck still to run/);
});

test('every check passed after the last change → ready at 100%', () => {
  const p = progress(new B().edit().run('npm test').run('npx tsc --noEmit'));
  assert.deepEqual([p.stage, p.percent], ['ready', 100]);
  assert.equal(p.detail, 'all green since the last change');
});

test('a failing check → fixing, and it names the failure', () => {
  const p = progress(new B().edit().run('npm test', 'fail'));
  assert.equal(p.stage, 'fixing');
  assert.equal(p.detail, 'tests failed');
});

test('editing after a green run drops the percentage back (proof goes stale)', () => {
  const p = progress(new B().edit().run('npm test').run('npx tsc --noEmit').edit());
  assert.deepEqual([p.stage, p.percent], ['changing', 0]);
  assert.match(p.detail, /re-run tests, typecheck/);
});

test('an unreadable result is "could not read", never a pass', () => {
  const p = progress(new B().edit().run('npm test | tail -5').run('npx tsc --noEmit'), both);
  assert.equal(p.stage, 'checking');
  assert.equal(p.percent, 50);
  assert.match(p.detail, /tests result unreadable/);
});

test('a "done" claim with no proof raises the warning until the checks pass', () => {
  const claimed = progress(new B().edit().say('All done, tests pass.'));
  assert.equal(claimed.unbackedClaim, true);
  const fixed = progress(new B().edit().say('All done, tests pass.').run('npm test').run('npx tsc --noEmit'));
  assert.equal(fixed.stage, 'ready');
  assert.equal(fixed.unbackedClaim, false);
});

test('renderBar: plain text has no escape codes; coloured text says the same things', () => {
  const p = progress(new B().edit().run('npm test').say('All done.'));
  const plain = renderBar(p, false);
  const coloured = renderBar(p, true);
  assert.doesNotMatch(plain, /\x1b/);
  assert.equal(plain, renderPlain(p));
  assert.match(coloured, /\x1b\[/);
  const words = coloured.replace(/\x1b\[[0-9;]*m/g, '');
  for (const piece of ['agenticdone', '50% (1/2)', 'Checking', 'typecheck still to run', '⚠ "done" had no proof']) {
    assert.ok(words.includes(piece), `coloured line is missing "${piece}": ${words}`);
    assert.ok(plain.includes(piece), `plain line is missing "${piece}": ${plain}`);
  }
  assert.match(plain, /^agenticdone · █{5}░{5} 50% \(1\/2\) · Checking: typecheck still to run · ⚠ "done" had no proof$/);
});

test('renderBar: colour fades red to green with progress, one colour per filled cell', () => {
  const at = (b: B) => renderBar(progress(b), true);
  const cellColours = (line: string) => [...line.matchAll(/\x1b\[38;5;(\d+)m█/g)].map((m) => Number(m[1]));
  assert.deepEqual(cellColours(at(new B().edit())), []);
  assert.deepEqual(cellColours(at(new B().edit().run('npm test'))), RAMP.slice(0, 5));
  assert.deepEqual(cellColours(at(new B().edit().run('npm test').run('npx tsc --noEmit'))), RAMP);
  assert.equal(RAMP[0], 196, 'starts red');
  assert.equal(RAMP.at(-1), 46, 'ends green');
});

// WCAG 2.x contrast of the dark label text (black) on each stage colour, using the standard xterm-256 palette.
const xterm = (n: number) => {
  const v = [0, 95, 135, 175, 215, 255];
  if (n >= 232) return [8 + (n - 232) * 10, 8 + (n - 232) * 10, 8 + (n - 232) * 10];
  const i = n - 16;
  return [v[Math.floor(i / 36)]!, v[Math.floor((i % 36) / 6)]!, v[i % 6]!];
};
const lum = ([r, g, b]: number[]) => {
  const c = [r, g, b].map((x) => { const s = x! / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const contrastWithBlack = (n: number) => (lum(xterm(n)) + 0.05) / 0.05;

test('accessibility: every stage label is dark text on a colour with at least 7:1 contrast (WCAG AAA)', () => {
  for (const [stage, bg] of Object.entries(PILL_BG)) {
    const ratio = contrastWithBlack(bg);
    assert.ok(ratio >= 7, `${stage} label contrast is ${ratio.toFixed(1)}:1`);
  }
});

test('accessibility: the stage is readable without colour (every stage has a word, never colour alone)', () => {
  const lines = [new B(), new B().edit(), new B().edit().run('npm test'), new B().edit().run('npm test', 'fail'), new B().edit().run('npm test').run('npx tsc --noEmit')].map((b) => renderPlain(progress(b)));
  for (const l of lines) assert.match(l, /(Exploring|Changing code|Needs fixing|Checking|Passing):/, l);
});

test('renderBar: the bar length follows the percentage, and is always 10 cells', () => {
  for (const [b, filled] of [[new B().edit(), 0], [new B().edit().run('npm test'), 5], [new B().edit().run('npm test').run('npx tsc --noEmit'), 10]] as const) {
    const line = renderBar(progress(b), false);
    const bar = line.match(/[█░]+/)![0];
    assert.equal(bar.length, 10);
    assert.equal(bar.replace(/░/g, '').length, filled);
  }
});

test('renderBar: setup and exploring show no bar, and point at the fix', () => {
  assert.match(renderBar(progress(new B().edit(), null), false), /no definition of done found yet · run: agenticdone init/);
  assert.doesNotMatch(renderBar(progress(new B()), false), /[█░]/);
});

test('presentation: the longest realistic line stays short enough for a normal terminal', () => {
  const worst = progress(new B().edit().say('All done.'), [tests, types, { name: 'lint', run: 'npm run lint' }]);
  const line = renderPlain(worst);
  assert.ok(line.length <= 100, `${line.length} characters: ${line}`);
});

test('presentation: "Passing" never claims the feature is finished, only that the checks are green', () => {
  const p = progress(new B().edit().run('npm test').run('npx tsc --noEmit'));
  const line = renderPlain(p);
  assert.match(line, /Passing: all green since the last change/);
  assert.doesNotMatch(line, /\b(done|finished|complete)\b/i);
});

test('the bar names the project when the work is somewhere other than where the session opened', () => {
  const s = sess(new B().edit());
  const p = computeProgress(s, both, judgeSession(s, both), undefined, 'tool');
  assert.equal(p.where, 'tool');
  assert.match(renderPlain(p), /^agenticdone · in tool · /);
  assert.match(renderBar(p, true).replace(/\x1b\[[0-9;]*m/g, ''), /agenticdone · in tool/);
  assert.equal(computeProgress(s, both, judgeSession(s, both)).where, undefined);
});
