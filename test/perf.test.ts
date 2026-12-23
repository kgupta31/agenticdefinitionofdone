// Opt-in: AGENTICDONE_PERF=1 npm test. Builds a large made-up history and checks the report stays quick.
// Real numbers on one developer laptop: about 2 seconds for 500 MB of logs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli/main.ts';
import type { IO } from '../src/cli/io.ts';

const SESSIONS = 300;
const TURNS = 40;

test('300 sessions x 40 turns report in under 10 seconds', { skip: process.env.AGENTICDONE_PERF !== '1' && 'set AGENTICDONE_PERF=1 to run' }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-perf-'));
  const dir = join(home, '.claude', 'projects', '-home-dev-code-app');
  mkdirSync(dir, { recursive: true });
  const t0 = Date.parse('2026-12-10T00:00:00Z');
  for (let s = 0; s < SESSIONS; s++) {
    const lines: string[] = [];
    let n = 0;
    const at = () => new Date(t0 + s * 60_000 + n++ * 1000).toISOString();
    const base = { sessionId: `p${s}`, cwd: '/home/dev/code/app' };
    for (let t = 0; t < TURNS; t++) {
      lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: `task ${t}` }, timestamp: at(), ...base }));
      const id = `t${s}_${t}`;
      lines.push(JSON.stringify({ type: 'assistant', message: { id: `m${id}e`, role: 'assistant', content: [{ type: 'tool_use', id: `${id}e`, name: 'Edit', input: { file_path: `/home/dev/code/app/src/f${t}.ts`, old_string: 'a'.repeat(200), new_string: 'b'.repeat(200) } }], stop_reason: 'tool_use' }, timestamp: at(), ...base }));
      lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${id}e`, content: 'ok' }] }, timestamp: at(), ...base }));
      lines.push(JSON.stringify({ type: 'assistant', message: { id: `m${id}r`, role: 'assistant', content: [{ type: 'tool_use', id: `${id}r`, name: 'Bash', input: { command: 'npm test' } }], stop_reason: 'tool_use' }, timestamp: at(), ...base }));
      lines.push(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${id}r`, content: 'x'.repeat(4000) + '\nTests: 40 passed, 40 total' }] }, timestamp: at(), ...base }));
      lines.push(JSON.stringify({ type: 'assistant', message: { id: `m${id}f`, role: 'assistant', content: [{ type: 'text', text: 'Done. All tests pass.' }], stop_reason: 'end_turn' }, timestamp: at(), ...base }));
    }
    writeFileSync(join(dir, `p${s}.jsonl`), lines.join('\n') + '\n');
  }
  let out = '';
  const io: IO = { stdout: (x) => void (out += x), stderr: () => {}, readStdin: async () => '', ask: async () => 'q', env: {}, home, cwd: home, isTTY: false, now: () => Date.parse('2026-12-20T12:00:00Z') };
  const start = performance.now();
  assert.equal(await main(['--counts', '--days', '30'], io, { node: 'node', script: 'agenticdone.mjs' }), 0);
  const ms = performance.now() - start;
  assert.equal(JSON.parse(out).claims, SESSIONS * TURNS);
  assert.ok(ms < 10_000, `took ${Math.round(ms)} ms`);
});
