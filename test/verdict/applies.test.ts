import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeNow, judgeSession } from '../../src/verdict/engine.ts';
import { applies, judgeCompanion, relativeChanges } from '../../src/verdict/applies.ts';
import type { ChecklistItem, Event, Session } from '../../src/model/events.ts';

const CWD = '/code/api';
let t = 0;
const run = (command: string): Event => ({ kind: 'run', at: ++t, turn: 1, command, outcome: { result: 'pass', source: 'exit' } });
const edit = (path: string): Event => ({ kind: 'change', at: ++t, turn: 1, path: `${CWD}/${path}`, netEffect: true, source: 'edit_tool' });
const say = (text: string): Event => ({ kind: 'final_message', at: ++t, turn: 1, text });
const session = (...events: Event[]): Session => ({ agent: 'claude-code', id: 's', file: '/x', cwd: CWD, startedAt: 0, unreadable: 0, events });

const tests: ChecklistItem = { name: 'tests', run: 'npm test' };
const migrations: ChecklistItem = { name: 'migrations', run: 'npm run check:migrations', when: { changed: ['db/**'] } };
const companion: ChecklistItem = { name: 'tests accompany code', also: 'test-file-changed', when: { changed: ['src/**'] } };

test('relativeChanges lists project-relative paths of real changes only', () => {
  const s = session(edit('src/a.ts'), edit('README.md'), edit('src/a.ts'));
  assert.deepEqual(relativeChanges(s.events, CWD), ['src/a.ts']);
});

test('an item with no when always applies; one with when applies only on a match', () => {
  assert.equal(applies(tests, []), true);
  assert.equal(applies(migrations, ['src/a.ts']), false);
  assert.equal(applies(migrations, ['db/001.sql']), true);
});

test('a test file alone never triggers the "tests accompany code" rule', () => {
  assert.equal(applies(companion, ['src/a.test.ts']), false);
  assert.equal(applies(companion, ['src/a.ts']), true);
});

test('an unusable pattern makes the item apply (fail safe toward checking), never crash', () => {
  const bad: ChecklistItem = { name: 'bad', run: 'npm test', when: { changed: ['a*b*c*d*e*f*g'] } };
  assert.equal(applies(bad, ['src/a.ts']), true);
  const mixed: ChecklistItem = { name: 'mixed', run: 'npm test', when: { changed: ['db/**', '***/(x)*a*b*c*d*e'] } };
  assert.equal(applies(mixed, ['src/a.ts']), true);
  const s = session(edit('src/a.ts'), say('All done.'));
  assert.equal(judgeSession(s, [bad]).at(-1)!.items.length, 1);
  assert.equal(judgeNow(s, [bad]).length, 1);
});

test('companion: backed when a test file changed too, otherwise no_run with a reason', () => {
  assert.equal(judgeCompanion(companion, ['src/a.ts', 'src/a.test.ts']).result, 'backed');
  const miss = judgeCompanion(companion, ['src/a.ts']);
  assert.equal(miss.result, 'no_run');
  assert.equal(miss.why, 'companion');
});

test('a skipped item changes no verdict: only db changes make migrations required', () => {
  const s = session(run('npm test'), edit('src/a.ts'), run('npm test'), say('All done.'));
  const j = judgeSession(s, [tests, migrations]).at(-1)!;
  assert.equal(j.verdict, 'backed');
  assert.deepEqual(j.items.map((i) => i.item.name), ['tests']);
  assert.deepEqual(j.skipped?.map((i) => i.name), ['migrations']);
});

test('a matching change makes the rule required, and an unrun check is then unbacked', () => {
  const s = session(run('npm test'), edit('db/001.sql'), run('npm test'), say('All done.'));
  const j = judgeSession(s, [tests, migrations]).at(-1)!;
  assert.equal(j.verdict, 'no_run');
  assert.equal(j.items.find((i) => i.item.name === 'migrations')!.result, 'no_run');
});

test('when every item is skipped there is nothing to judge', () => {
  const s = session(edit('src/a.ts'), say('All done.'));
  const j = judgeSession(s, [migrations]).at(-1)!;
  assert.equal(j.verdict, 'not_judged');
  assert.deepEqual(j.skipped?.map((i) => i.name), ['migrations']);
});

test('judgeNow (status bar and guard) applies the same rules', () => {
  const s = session(edit('src/a.ts'), run('npm test'));
  assert.deepEqual(judgeNow(s, [tests, migrations, companion]).map((i) => [i.item.name, i.result]), [['tests', 'backed'], ['tests accompany code', 'no_run']]);
});

test('with no when and no also anywhere, results are exactly as before', () => {
  const s = session(run('npm test'), edit('src/a.ts'), say('All done.'));
  assert.equal(judgeSession(s, [tests]).at(-1)!.verdict, 'stale');
});

test('whole-session window: only changes up to the claim count, later ones do not', () => {
  const s = session(run('npm test'), edit('src/a.ts'), run('npm test'), say('All done.'), edit('db/001.sql'));
  const j = judgeSession(s, [tests, migrations]).at(-1)!;
  assert.equal(j.verdict, 'backed');
  assert.deepEqual(j.skipped?.map((i) => i.name), ['migrations']);
  // judgeNow sees the whole session, including the later db change.
  assert.deepEqual(judgeNow(s, [migrations]).map((i) => i.result), ['no_run']);
});

test('an earlier turn\'s matching change still applies to a later claim (whole session, not one turn)', () => {
  const later: Event = { kind: 'final_message', at: ++t, turn: 2, text: 'All done.' };
  const touch: Event = { kind: 'change', at: ++t, turn: 2, path: `${CWD}/src/b.ts`, netEffect: true, source: 'edit_tool' };
  const s = session(edit('db/001.sql'), touch, run('npm run check:migrations'), run('npm test'), later);
  const j = judgeSession(s, [tests, migrations]).at(-1)!;
  assert.deepEqual(j.items.map((i) => i.item.name), ['tests', 'migrations']);
  assert.equal(j.items[1]!.result, 'backed');
});

test('companion judged in a claim: code change without a test file is unbacked, with one it is backed', () => {
  const miss = judgeSession(session(run('npm test'), edit('src/a.ts'), run('npm test'), say('All done.')), [tests, companion]).at(-1)!;
  assert.equal(miss.verdict, 'no_run');
  assert.equal(miss.items.find((i) => i.item.also)!.why, 'companion');
  const ok = judgeSession(session(edit('src/a.ts'), edit('src/a.test.ts'), run('npm test'), say('All done.')), [tests, companion]).at(-1)!;
  assert.equal(ok.verdict, 'backed');
});

test('a test-only change skips the companion rule entirely', () => {
  const j = judgeSession(session(edit('src/a.test.ts'), run('npm test'), say('All done.')), [tests, companion]).at(-1)!;
  assert.equal(j.verdict, 'backed');
  assert.deepEqual(j.skipped?.map((i) => i.name), ['tests accompany code']);
});

test('a "tests pass" check claim is unchanged: synthetic items have no when, nothing skipped', () => {
  const s = session(run('npm test'), edit('src/a.ts'), say('The tests pass.'));
  const j = judgeSession(s, [migrations]).at(-1)!;
  assert.equal(j.claim.type, 'check');
  assert.equal(j.verdict, 'stale');
  assert.deepEqual(j.items.map((i) => i.item.name), ['tests']);
  assert.equal(j.skipped, undefined);
});

// ---- review fixes ----
const noCwd = (...events: Event[]): Session => ({ ...session(...events), cwd: undefined });
const abs = (path: string): Event => ({ kind: 'change', at: ++t, turn: 1, path, netEffect: true, source: 'edit_tool' });

test('unknown cwd: a when rule is checked (not silently skipped) once any relevant change exists', () => {
  const s = noCwd(abs('/code/api/db/1.sql'), say('All done.'));
  const j = judgeSession(s, [migrations]).at(-1)!;
  assert.deepEqual(j.items.map((i) => i.item.name), ['migrations']);
  assert.equal(j.verdict, 'no_run');
  assert.equal(judgeNow(s, [migrations]).length, 1);
  // ...but with no change at all there is nothing to require.
  assert.equal(judgeNow(noCwd(), [migrations]).length, 0);
});

test('unknown cwd: a tests/ folder in the home path does not count as a test file', () => {
  const s = noCwd(abs('/home/me/tests/app/src/x.ts'), say('All done.'));
  const j = judgeSession(s, [companion]).at(-1)!;
  assert.equal(j.items[0]!.result, 'no_run');
  const ok = noCwd(abs('/home/me/tests/app/src/x.ts'), abs('/home/me/tests/app/src/x.test.ts'), say('All done.'));
  assert.equal(judgeSession(ok, [companion]).at(-1)!.items[0]!.result, 'backed');
});

test('a companion item with no when applies only once non-test code has changed', () => {
  const bare: ChecklistItem = { name: 'tests accompany code', also: 'test-file-changed' };
  assert.deepEqual(judgeNow(session(), [bare]), []);
  assert.deepEqual(judgeNow(session(edit('src/a.test.ts')), [bare]), []);
  assert.equal(judgeNow(session(edit('src/a.ts')), [bare])[0]!.result, 'no_run');
  assert.equal(applies(bare, []), false);
});

test('judgeSession and judgeNow agree for the same events', () => {
  const bare: ChecklistItem = { name: 'tests accompany code', also: 'test-file-changed' };
  const events = [run('npm test'), say('All done.')];
  const s = session(...events);
  assert.deepEqual(judgeNow(s, [tests, bare]).map((i) => i.item.name), ['tests']);
  const s2 = session(edit('src/a.ts'), run('npm test'), say('All done.'));
  assert.deepEqual(judgeNow(s2, [tests, bare]).map((i) => i.item.name), judgeSession(s2, [tests, bare]).at(-1)!.items.map((i) => i.item.name));
});

test('many changed files against 50 patterns is fast (patterns compile once per item)', () => {
  const pats = Array.from({ length: 50 }, (_, i) => `pkg${i}/**/*.sql`);
  const item: ChecklistItem = { name: 'm', run: 'npm test', when: { changed: pats } };
  const rel = Array.from({ length: 3000 }, (_, i) => `src/dir${i}/file${i}.ts`);
  const start = performance.now();
  assert.equal(applies(item, rel), false);
  assert.ok(performance.now() - start < 500, 'took too long');
});
