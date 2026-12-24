import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { followWork, projectRootOf } from '../src/sessions/live.ts';
import { main } from '../src/cli/main.ts';
import type { Event, Session } from '../src/model/events.ts';
import type { IO } from '../src/cli/io.ts';

const change = (path: string, at: number, netEffect = true): Event => ({ kind: 'change', at, turn: 1, path, netEffect, source: 'edit_tool' });
const sess = (cwd: string | undefined, ...events: Event[]): Session => ({ agent: 'claude-code', id: 's', file: '/x.jsonl', cwd, startedAt: 0, events, unreadable: 0 });
// Windows joins paths with backslashes, so compare in one canonical form.
const markers = (...roots: string[]) => (p: string) => {
  const q = p.replace(/\\/g, '/');
  return roots.some((r) => q === `${r}/package.json` || q === `${r}/.git`);
};

test('work inside the folder the session opened in: nothing moves', () => {
  const s = sess('/code/api', change('/code/api/src/a.ts', 1));
  assert.equal(followWork(s, markers('/code/api')), undefined);
  assert.equal(s.cwd, '/code/api');
});

test('work in a different project: the bar follows it', () => {
  const s = sess('/code/gateway', change('/code/tool/src/a.ts', 1), change('/code/tool/src/b.ts', 2));
  assert.equal(followWork(s, markers('/code/tool')), '/code/tool');
  assert.equal(s.cwd, '/code/tool');
});

test('with two other projects it follows the most recent edit', () => {
  const s = sess('/code/gateway', change('/code/one/a.ts', 1), change('/code/two/b.ts', 2));
  assert.equal(followWork(s, markers('/code/one', '/code/two')), '/code/two');
});

test('scratch files, notes and agent memory are not "the project"', () => {
  const s = sess('/code/gateway', change('/private/tmp/x/script.py', 1), change('/code/tool/README.md', 2), change('/Users/me/.claude/projects/m/memory.md', 3), change('/code/tool/docs/a.ts', 4));
  assert.equal(followWork(s, markers('/code/tool', '/private/tmp/x')), undefined);
  assert.equal(s.cwd, '/code/gateway');
});

test('an edit that changed nothing, or a folder that is not a project, does not move the bar', () => {
  assert.equal(followWork(sess('/code/g', change('/code/tool/a.ts', 1, false)), markers('/code/tool')), undefined);
  assert.equal(followWork(sess('/code/g', change('/loose/folder/a.ts', 1)), markers()), undefined);
});

test('no edits at all: still just exploring, nothing moves', () => {
  assert.equal(followWork(sess('/code/g'), markers('/code/g')), undefined);
});

test('projectRootOf finds the nearest project folder and stops instead of walking forever', () => {
  assert.equal(projectRootOf('/code/tool/src/deep/a.ts', markers('/code/tool')), '/code/tool');
  assert.equal(projectRootOf('/a/b/c.ts', () => false), undefined);
});

test('end to end: the session opened in one folder, the work happened in another, and the bar says so', async () => {
  // Not under the system temp folder: the tool treats that as scratch space, never as a project.
  const dir = mkdtempSync(join(fileURLToPath(new URL('..', import.meta.url)), '.test-tmp-'));
  try {
    const proj = join(dir, 'tool');
    mkdirSync(join(proj, 'src'), { recursive: true });
    writeFileSync(join(proj, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
    const opened = join(dir, 'elsewhere');
    mkdirSync(opened);
    const fixture = readFileSync(new URL('./fixtures/claude-code/stale.jsonl', import.meta.url), 'utf8');
    // Same session, but the edits now happen in `tool/` while the session was opened in `elsewhere/`.
    // Paths go into JSON text, so backslashes (Windows) must be escaped.
    const esc = (p: string) => JSON.stringify(p).slice(1, -1);
    const log = fixture.replaceAll('/home/dev/code/api/src', esc(join(proj, 'src'))).replaceAll('/home/dev/code/api', esc(opened));
    const file = join(dir, 'session.jsonl');
    writeFileSync(file, log);
    let out = '';
    const io: IO = { stdout: (s) => void (out += s), stderr: () => {}, readStdin: async () => JSON.stringify({ transcript_path: file, cwd: opened }), ask: async () => '', env: { NO_COLOR: '1' }, home: dir, cwd: dir, isTTY: false, now: () => 0 };
    assert.equal(await main(['bar-line'], io, { node: 'node', script: 'x.mjs' }), 0);
    assert.match(out, /^agenticdone · in tool · /, out);
    assert.doesNotMatch(out, /Exploring/, 'must not claim nothing changed');
    assert.equal(out.trim().split('\n').length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
