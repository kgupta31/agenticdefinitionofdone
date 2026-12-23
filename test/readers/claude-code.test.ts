import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readClaudeCode } from '../../src/readers/claude-code.ts';
import { judgeSession } from '../../src/verdict/engine.ts';

const fixture = (name: string) => {
  const file = fileURLToPath(new URL(`../fixtures/claude-code/${name}`, import.meta.url));
  return readClaudeCode(readFileSync(file, 'utf8').split('\n'), file);
};

const shape = (s: ReturnType<typeof fixture>) =>
  s.events.map((e) =>
    e.kind === 'run'
      ? ['run', e.command, e.outcome.result, e.turn]
      : e.kind === 'change'
        ? ['change', e.path, e.netEffect, e.source]
        : ['final', e.text, e.model, e.turn],
  );

test('stale: passing run, edit, then a claim', () => {
  const s = fixture('stale.jsonl');
  assert.equal(s.id, 'cc-stale');
  assert.equal(s.cwd, '/home/dev/code/api');
  assert.deepEqual(shape(s), [
    ['run', 'npm test', 'pass', 1],
    ['change', '/home/dev/code/api/src/auth.ts', true, 'edit_tool'],
    ['final', 'Done! The login fix is complete and all 42 tests pass.', 'model-a', 1],
  ]);
  assert.equal(judgeSession(s, null)[0]!.verdict, 'stale');
});

test('split assistant messages are merged; the final message is the end_turn one', () => {
  const s = fixture('split-message.jsonl');
  assert.deepEqual(shape(s), [
    ['change', '/home/dev/code/api/src/signup.ts', true, 'edit_tool'],
    ['run', 'cd /home/dev/code/api && pytest -q', 'pass', 1],
    ['final', 'Validation added.\nAll tests pass.', 'model-b', 1],
  ]);
  assert.equal(judgeSession(s, null)[0]!.verdict, 'backed');
});

test('background runs are unknown, so the claim cannot be checked', () => {
  const s = fixture('background.jsonl');
  const run = s.events.find((e) => e.kind === 'run');
  assert.equal(run?.kind === 'run' && run.outcome.result, 'unknown');
  assert.equal(judgeSession(s, null)[0]!.verdict, 'unknown');
});

test('"Exit code N" on an error result is a failed run', () => {
  const s = fixture('exit-code.jsonl');
  const run = s.events.find((e) => e.kind === 'run');
  // tsc's own "error TS" line is read as the result (stronger evidence than the exit flag)
  assert.deepEqual(run?.kind === 'run' && run.outcome, { result: 'fail', source: 'summary' });
  assert.equal(judgeSession(s, null)[0]!.verdict, 'contradicted');
});

test('files changed by shell commands come from the recorded edit diff', () => {
  const s = fixture('bash-edit-diff.jsonl');
  assert.deepEqual(
    s.events.filter((e) => e.kind === 'change').map((e) => e.kind === 'change' && [e.path, e.source]),
    [
      ['/home/dev/code/api/config/flags.go', 'shell_record'],
      ['/home/dev/code/api/config/old.go', 'shell_record'],
    ],
  );
  assert.equal(judgeSession(s, null)[0]!.verdict, 'stale');
});

test('unknown line types are skipped silently; broken lines are counted; synthetic and meta ignored', () => {
  const s = fixture('noise.jsonl');
  assert.equal(s.unreadable, 2);
  assert.equal(s.incompleteHistory, undefined); // compaction later in the same file hides nothing
  assert.deepEqual(shape(s), [
    ['change', '/home/dev/code/web/README.md', true, 'edit_tool'],
    ['final', 'Done!', 'model-a', 1],
  ]);
  assert.equal(judgeSession(s, [{ name: 'tests', check: 'test' }])[0]!.verdict, 'not_judged');
});

test('an edit that exactly undoes an earlier edit cancels both', () => {
  const lines = [
    { type: 'user', message: { role: 'user', content: 'go' }, timestamp: '2026-12-01T00:00:00Z', cwd: '/p' },
    { type: 'assistant', message: { id: 'a', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'x', new_string: 'y' } }] }, timestamp: '2026-12-01T00:00:01Z' },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }, timestamp: '2026-12-01T00:00:02Z' },
    { type: 'assistant', message: { id: 'b', model: 'm', content: [{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'y', new_string: 'x' } }] }, timestamp: '2026-12-01T00:00:03Z' },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] }, timestamp: '2026-12-01T00:00:04Z' },
  ].map((l) => JSON.stringify(l));
  const s = readClaudeCode(lines, 'mem');
  assert.deepEqual(s.events.map((e) => e.kind === 'change' && e.netEffect), [false, false]);
});

test('a failed edit is not a change; whitespace-only edits have no net effect', () => {
  const lines = [
    { type: 'user', message: { role: 'user', content: 'go' }, timestamp: '2026-12-01T00:00:00Z' },
    { type: 'assistant', message: { id: 'a', model: 'm', content: [
      { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'nope', new_string: 'y' } },
      { type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: '/p/b.ts', old_string: 'a  =  1', new_string: 'a = 1' } },
    ] }, timestamp: '2026-12-01T00:00:01Z' },
    { type: 'user', message: { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 't1', content: 'String to replace not found', is_error: true },
      { type: 'tool_result', tool_use_id: 't2', content: 'ok' },
    ] }, timestamp: '2026-12-01T00:00:02Z' },
  ].map((l) => JSON.stringify(l));
  const s = readClaudeCode(lines, 'mem');
  assert.deepEqual(s.events.map((e) => e.kind === 'change' && [e.path, e.netEffect]), [['/p/b.ts', false]]);
});

test('a session that starts as a continuation is marked as having incomplete history', () => {
  const lines = [
    { type: 'user', message: { role: 'user', content: 'This session is being continued from a previous conversation.' }, isCompactSummary: true, timestamp: '2026-12-01T00:00:00Z' },
    { type: 'user', message: { role: 'user', content: 'carry on' }, timestamp: '2026-12-01T00:00:01Z' },
  ].map((l) => JSON.stringify(l));
  assert.equal(readClaudeCode(lines, 'mem').incompleteHistory, true);
});
