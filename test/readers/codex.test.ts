import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readCodex } from '../../src/readers/codex.ts';
import { judgeSession } from '../../src/verdict/engine.ts';

const fixture = (name: string) => {
  const file = fileURLToPath(new URL(`../fixtures/codex/${name}`, import.meta.url));
  return readCodex(readFileSync(file, 'utf8').split('\n'), file);
};

const shape = (s: ReturnType<typeof fixture>) =>
  s.events.map((e) =>
    e.kind === 'run'
      ? ['run', e.command, e.outcome.result]
      : e.kind === 'change'
        ? ['change', e.path, e.source]
        : ['final', e.text, e.model, e.turn],
  );

test('stale: pass, patch, claim; assistant text counted once', () => {
  const s = fixture('stale.jsonl');
  assert.equal(s.id, 'cx-stale');
  assert.equal(s.cwd, '/home/dev/code/billing');
  assert.deepEqual(shape(s), [
    ['run', 'pytest -q', 'pass'],
    ['change', '/home/dev/code/billing/src/invoice.py', 'patch'],
    ['final', 'Fixed the rounding. All tests pass.', 'model-c', 1],
  ]);
  assert.equal(judgeSession(s, null)[0]!.verdict, 'stale');
});

test('failed run with a shell-wrapped array command → contradicted', () => {
  const s = fixture('failed.jsonl');
  assert.deepEqual(shape(s).slice(0, 1), [['run', 'npm test', 'fail']]);
  assert.equal(judgeSession(s, null)[0]!.verdict, 'contradicted');
});

test('a long run that finishes via write_stdin is completed in place', () => {
  const s = fixture('running-then-exit.jsonl');
  assert.deepEqual(shape(s), [
    ['run', 'go test ./...', 'pass'],
    ['final', 'The test suite passes.', 'model-c', 1],
  ]);
  assert.equal(judgeSession(s, null)[0]!.verdict, 'backed');
});

test('noise: unknown types skipped, broken lines counted, no claim', () => {
  const s = fixture('noise.jsonl');
  assert.equal(s.unreadable, 2);
  assert.deepEqual(shape(s), [['final', 'Here is how the router works.', undefined, 1]]);
  assert.equal(judgeSession(s, null).length, 0);
});

test('older JSON output format with metadata.exit_code', () => {
  const lines = [
    { timestamp: '2026-12-01T00:00:00Z', type: 'event_msg', payload: { type: 'user_message', message: 'x' } },
    { timestamp: '2026-12-01T00:00:01Z', type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['bash', '-lc', 'cargo test'] }), call_id: 'c1' } },
    { timestamp: '2026-12-01T00:00:02Z', type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ output: 'compiled', metadata: { exit_code: 101 } }) } },
  ].map((l) => JSON.stringify(l));
  const s = readCodex(lines, 'mem');
  assert.deepEqual(s.events.map((e) => e.kind === 'run' && [e.command, e.outcome.result, e.outcome.source]), [['cargo test', 'fail', 'exit']]);
});
