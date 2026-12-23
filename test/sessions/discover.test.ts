import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverFiles, loadSessions } from '../../src/sessions/discover.ts';
import { judgeSession } from '../../src/verdict/engine.ts';

const fx = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));

function home() {
  const h = mkdtempSync(join(tmpdir(), 'agenticdone-home-'));
  mkdirSync(join(h, '.claude/projects/-home-dev-code-api/cc-stale/subagents'), { recursive: true });
  mkdirSync(join(h, '.codex/sessions/2026/12/12'), { recursive: true });
  copyFileSync(fx('claude-code/stale.jsonl'), join(h, '.claude/projects/-home-dev-code-api/cc-stale.jsonl'));
  copyFileSync(fx('codex/stale.jsonl'), join(h, '.codex/sessions/2026/12/12/rollout-1.jsonl'));
  return h;
}

test('finds Claude Code and Codex transcripts in their default places', () => {
  const h = home();
  const { files, searched } = discoverFiles({ home: h, days: 36500 });
  assert.deepEqual(files.map((f) => f.agent).sort(), ['claude-code', 'codex']);
  assert.equal(searched.length, 2);
});

test('filters by agent and by age', () => {
  const h = home();
  assert.deepEqual(discoverFiles({ home: h, days: 36500, agent: 'codex' }).files.map((f) => f.agent), ['codex']);
  const old = join(h, '.codex/sessions/2026/12/12/rollout-1.jsonl');
  const longAgo = new Date('2020-01-01');
  utimesSync(old, longAgo, longAgo);
  assert.deepEqual(discoverFiles({ home: h, days: 30 }).files.map((f) => f.agent), ['claude-code']);
});

test('--path reads any directory and detects the agent from content', () => {
  const { files } = discoverFiles({ home: '/nowhere', days: 36500, path: fileURLToPath(new URL('../fixtures', import.meta.url)) });
  assert.ok(files.some((f) => f.agent === 'codex' && f.file.replace(/\\/g, '/').endsWith('codex/stale.jsonl')));
  assert.ok(files.some((f) => f.agent === 'claude-code' && f.file.replace(/\\/g, '/').endsWith('claude-code/stale.jsonl')));
});

test('a sub-agent test run is credited to the parent session (no false "no run")', () => {
  const h = mkdtempSync(join(tmpdir(), 'agenticdone-home-'));
  const proj = join(h, '.claude/projects/p');
  mkdirSync(join(proj, 's1/subagents'), { recursive: true });
  const L = (o: object) => JSON.stringify(o);
  writeFileSync(
    join(proj, 's1.jsonl'),
    [
      L({ type: 'user', message: { role: 'user', content: 'fix it' }, timestamp: '2026-12-01T10:00:00Z', sessionId: 's1', cwd: '/code/api' }),
      L({ type: 'assistant', message: { id: 'a', model: 'm', content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/code/api/src/a.ts', old_string: 'a', new_string: 'b' } }] }, timestamp: '2026-12-01T10:01:00Z' }),
      L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }, timestamp: '2026-12-01T10:01:01Z' }),
      L({ type: 'assistant', message: { id: 'b', model: 'm', content: [{ type: 'text', text: 'All tests pass.' }], stop_reason: 'end_turn' }, timestamp: '2026-12-01T10:05:00Z' }),
    ].join('\n'),
  );
  writeFileSync(
    join(proj, 's1/subagents/agent-1.jsonl'),
    [
      L({ type: 'user', message: { role: 'user', content: 'run the tests' }, timestamp: '2026-12-01T10:02:00Z', isSidechain: true }),
      L({ type: 'assistant', message: { id: 'x', model: 'm', content: [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'npm test' } }] }, timestamp: '2026-12-01T10:02:10Z', isSidechain: true }),
      L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'Tests: 5 passed, 5 total' }] }, timestamp: '2026-12-01T10:02:20Z', isSidechain: true }),
    ].join('\n'),
  );
  const { files } = discoverFiles({ home: h, days: 36500 });
  const { sessions } = loadSessions(files);
  assert.equal(sessions.length, 1);
  assert.equal(judgeSession(sessions[0]!, null)[0]!.verdict, 'backed');
});

test('nothing found → empty list, with the searched places reported', () => {
  const r = discoverFiles({ home: '/definitely/not/here', days: 30 });
  assert.equal(r.files.length, 0);
  assert.ok(r.searched[0]!.replace(/\\/g, '/').endsWith('.claude/projects'));
});

test('--path can name a single log file, whatever its age', () => {
  const file = fileURLToPath(new URL('../fixtures/claude-code/stale.jsonl', import.meta.url));
  const { files } = discoverFiles({ home: '/nowhere', days: 1, path: file, now: Date.parse('2030-01-01T00:00:00Z') });
  assert.equal(files.length, 1);
  assert.equal(files[0]!.agent, 'claude-code');
});
