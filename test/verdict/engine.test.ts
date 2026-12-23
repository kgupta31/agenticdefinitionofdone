import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeSession, quietUnverifiedTurns } from '../../src/verdict/engine.ts';
import type { ChecklistItem, Event, Outcome, Session } from '../../src/model/events.ts';

// Tiny builder: events get increasing timestamps in the order written.
function session(build: (b: Builder) => void, cwd = '/code/api'): Session {
  const b = new Builder();
  build(b);
  return { agent: 'claude-code', id: 's1', file: '/x.jsonl', cwd, startedAt: 0, events: b.events, unreadable: 0 };
}

class Builder {
  events: Event[] = [];
  private t = 0;
  private turnNo = 1;
  turn() {
    this.turnNo++;
    return this;
  }
  run(command: string, result: Outcome['result'] = 'pass', extra: Partial<Extract<Event, { kind: 'run' }>> = {}) {
    this.events.push({ kind: 'run', at: ++this.t, turn: this.turnNo, command, outcome: { result, source: 'exit' }, ...extra });
    return this;
  }
  edit(path: string, netEffect = true) {
    this.events.push({ kind: 'change', at: ++this.t, turn: this.turnNo, path, netEffect, source: 'edit_tool' });
    return this;
  }
  say(text: string) {
    this.events.push({ kind: 'final_message', at: ++this.t, turn: this.turnNo, text, model: 'model-a' });
    return this;
  }
}

const tests: ChecklistItem = { name: 'tests', check: 'test' };
const lint: ChecklistItem = { name: 'lint', run: 'npm run lint' };

test('1. passing run, no change after → backed', () => {
  const [j] = judgeSession(session((b) => b.run('npm test').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'backed');
});

test('2. passing run, then a code edit → stale, with the changed path', () => {
  const [j] = judgeSession(session((b) => b.run('npm test').edit('src/a.ts').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'stale');
  assert.deepEqual(j!.items[0]!.changedAfter, ['src/a.ts']);
});

test('3. passing run, then a docs edit → still backed', () => {
  const [j] = judgeSession(session((b) => b.run('npm test').edit('README.md').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'backed');
});

test('4. last run failed → contradicted', () => {
  const [j] = judgeSession(session((b) => b.run('npm test', 'pass').run('npm test', 'fail').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'contradicted');
});

test('5. last run unknown → unknown (could not check)', () => {
  const [j] = judgeSession(session((b) => b.run('npm test', 'unknown').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'unknown');
});

test('5b. masked command is unknown even if its exit looked fine', () => {
  const [j] = judgeSession(session((b) => b.run('npm test | tail -5', 'pass').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'unknown');
});

test('6. no run at all → no_run', () => {
  const [j] = judgeSession(session((b) => b.edit('src/a.ts').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'no_run');
});

test('7. "Done!" in a turn with no relevant change → not judged', () => {
  const [j] = judgeSession(session((b) => b.edit('README.md').say('Done!')), [tests]);
  assert.equal(j!.verdict, 'not_judged');
});

test('8. "Done!" checks the whole definition of done; missing lint → no_run', () => {
  const [j] = judgeSession(session((b) => b.edit('src/a.ts').run('npm test').say('Done!')), [tests, lint]);
  assert.equal(j!.verdict, 'no_run');
  assert.deepEqual(
    j!.items.map((i) => [i.item.name, i.result]),
    [['tests', 'backed'], ['lint', 'no_run']],
  );
});

test('9. "Done!" without any checklist → no_checklist', () => {
  const [j] = judgeSession(session((b) => b.edit('src/a.ts').run('npm test').say('Done!')), null);
  assert.equal(j!.verdict, 'no_checklist');
});

test('10. worst item wins: stale + contradicted → contradicted', () => {
  const [j] = judgeSession(
    session((b) => b.run('npm test').run('npm run lint', 'fail').edit('src/a.ts').say('Done.')),
    [tests, lint],
  );
  assert.equal(j!.verdict, 'contradicted');
});

test('11. an edit with no net effect after the run → backed', () => {
  const [j] = judgeSession(session((b) => b.run('npm test').edit('src/a.ts', false).say('All tests pass.')), null);
  assert.equal(j!.verdict, 'backed');
});

test('12. a run from an earlier turn still counts', () => {
  const [j] = judgeSession(session((b) => b.run('npm test').say('Tests run.').turn().say('All tests pass.')), null);
  assert.equal(j!.verdict, 'backed');
});

test('13. two claims are judged independently', () => {
  const js = judgeSession(
    session((b) => b.run('npm test').say('All tests pass.').turn().edit('src/a.ts').say('All tests pass.')),
    null,
  );
  assert.deepEqual(js.map((j) => j.verdict), ['backed', 'stale']);
});

test('14. item with an exact run matches equivalent forms (npm run test ≡ npm test)', () => {
  const item: ChecklistItem = { name: 'tests', run: 'npm test' };
  const [j] = judgeSession(session((b) => b.edit('src/a.ts').run('cd api && npm run test').say('Done.')), [item]);
  assert.equal(j!.verdict, 'backed');
});

test('15. unknown command whose output looked like a test run counts as a test run', () => {
  const [j] = judgeSession(
    session((b) => b.edit('src/a.ts').run('./scripts/check.sh', 'pass', { outputLooksLikeTest: true }).say('All tests pass.')),
    null,
  );
  assert.equal(j!.verdict, 'backed');
});

test('16. a custom classifier (project profile) is honoured', () => {
  const classify = (cmd: string) =>
    cmd === 'make check'
      ? { check: 'test' as const, masked: false, narrowed: false, watch: false }
      : { check: null, masked: false, narrowed: false, watch: false };
  const [j] = judgeSession(session((b) => b.edit('src/a.ts').run('make check').say('All tests pass.')), null, classify);
  assert.equal(j!.verdict, 'backed');
});

test('17. edits outside the project root do not make a claim stale', () => {
  const [j] = judgeSession(session((b) => b.run('npm test').edit('/tmp/scratch.ts').say('All tests pass.')), null);
  assert.equal(j!.verdict, 'backed');
});

test('18. messages without a claim produce no judgement', () => {
  assert.equal(judgeSession(session((b) => b.say('Here is what I found.')), null).length, 0);
});

test('quiet turns: code changed after the last test run, and no claim made', () => {
  const s = session((b) =>
    b.run('npm test').edit('src/a.ts').say('I updated the parser.').turn().run('npm test').say('Ran the tests.'),
  );
  assert.equal(quietUnverifiedTurns(s), 1);
});

test('no run visible in a compacted or resumed session → could not check, not "never ran"', () => {
  const s = session((b) => b.edit('src/a.ts').say('All tests pass.'));
  s.incompleteHistory = true;
  assert.equal(judgeSession(s, null)[0]!.verdict, 'unknown');
});

test('a deliberate break-and-restore check is not a contradiction', () => {
  const s = session((b) =>
    b.edit('src/a.ts').run('cp src/a.ts /tmp/a && sed -i "s/x/y/" src/a.ts && npm test; cp /tmp/a src/a.ts', 'fail', { outcome: { result: 'fail', source: 'summary' } }).say('All tests pass.'),
  );
  assert.equal(judgeSession(s, null)[0]!.verdict, 'unknown');
});
