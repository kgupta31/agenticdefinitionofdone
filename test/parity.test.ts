// The live guard and the history report must never disagree about the same turn: both go through
// analyzeSession, and this test holds them to it on every made-up Claude Code session we have.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeDemoHome } from '../src/demo/data.ts';
import { readClaudeCode } from '../src/readers/claude-code.ts';
import { analyzeSession, ProjectCache } from '../src/analyze.ts';
import { main } from '../src/cli/main.ts';
import type { IO } from '../src/cli/io.ts';

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.jsonl') ? [join(d, f)] : []));

const home = mkdtempSync(join(tmpdir(), 'agenticdone-parity-'));
makeDemoHome(home, Date.parse('2026-12-20T12:00:00Z'));
const files = [...walk(join(home, '.claude', 'projects')), ...walk(fileURLToPath(new URL('./fixtures/claude-code', import.meta.url)))];
const UNBACKED = new Set(['contradicted', 'stale', 'no_run']);

test('there are enough sessions to make the comparison meaningful', () => assert.ok(files.length >= 15));

for (const file of files) {
  test(`guard and report agree: ${file.split('/').slice(-2).join('/')}`, async () => {
    const session = readClaudeCode(readFileSync(file, 'utf8').split('\n'), file);
    const report = analyzeSession(session, new ProjectCache());
    const turn = Math.max(0, ...session.events.map((e) => e.turn));
    const last = report.judgements.filter((j) => j.turn === turn).at(-1);
    const finalText = session.events.filter((e) => e.kind === 'final_message' && e.turn === turn).at(-1);

    let out = '';
    const io: IO = {
      stdout: (s) => void (out += s),
      stderr: () => {},
      readStdin: async () => JSON.stringify({ transcript_path: file, stop_hook_active: false, last_assistant_message: finalText?.kind === 'final_message' ? finalText.text : '' }),
      ask: async () => 'q',
      env: {},
      home: mkdtempSync(join(tmpdir(), 'agenticdone-parity-home-')),
      cwd: home,
      isTTY: false,
      now: () => Date.parse('2026-12-20T12:00:00Z'),
    };
    assert.equal(await main(['guard-hook'], io, { node: 'node', script: 'agenticdone.mjs' }), 0);
    const blocked = out.trim() ? JSON.parse(out).decision === 'block' : false;
    assert.equal(blocked, !!last && UNBACKED.has(last.verdict), `report said ${last?.verdict ?? 'no claim'}, guard ${blocked ? 'blocked' : 'allowed'}`);
  });
}
