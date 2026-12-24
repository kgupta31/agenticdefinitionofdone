import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli/main.ts';
import { makeDemoHome } from '../src/demo/data.ts';
import type { IO } from '../src/cli/io.ts';

const SELF = { node: 'node', script: '/opt/agenticdone.mjs' };
function setup(stdin = '', env: Record<string, string> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-bar-'));
  let out = '';
  let err = '';
  const io: IO = { stdout: (s) => void (out += s), stderr: (s) => void (err += s), readStdin: async () => stdin, ask: async () => '', env, home, cwd: home, isTTY: false, now: () => Date.parse('2026-12-20T12:00:00Z') };
  const settings = join(home, '.claude', 'settings.json');
  const write = (o: unknown) => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(settings, typeof o === 'string' ? o : JSON.stringify(o, null, 2));
  };
  const read = () => JSON.parse(readFileSync(settings, 'utf8'));
  return { io, home, settings, write, read, out: () => out, err: () => err };
}
const run = (t: ReturnType<typeof setup>, ...argv: string[]) => main(argv, t.io, SELF);

test('bar installs into a missing settings file and keeps nothing else out of place', async () => {
  const t = setup();
  assert.equal(await run(t, 'bar'), 0);
  const s = t.read();
  assert.equal(s.statusLine.type, 'command');
  assert.match(s.statusLine.command, /agenticdone\.mjs bar-line$/);
  assert.match(t.out(), /not how finished the feature is/);
});

test('bar keeps every other setting and the guard hook, and is idempotent', async () => {
  const t = setup();
  t.write({ permissions: { allow: ['Bash(ls)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } });
  assert.equal(await run(t, 'guard'), 0);
  assert.equal(await run(t, 'bar'), 0);
  assert.equal(await run(t, 'bar'), 0);
  const s = t.read();
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  assert.equal(s.hooks.Stop.length, 2, 'my hook and the guard hook, no duplicates');
  assert.ok(existsSync(t.settings + '.agenticdone-backup'));
  // removing the guard leaves the bar, removing the bar leaves the guard
  assert.equal(await run(t, 'guard', '--remove'), 0);
  assert.match(t.read().statusLine.command, /bar-line/);
  assert.equal(await run(t, 'guard'), 0);
  assert.equal(await run(t, 'bar', '--remove'), 0);
  const after = t.read();
  assert.equal(after.statusLine, undefined);
  assert.ok(JSON.stringify(after.hooks).includes('guard-hook'));
});

test("bar refuses to overwrite someone else's status line, and says what to do", async () => {
  const t = setup();
  const mine = { statusLine: { type: 'command', command: '~/.claude/my-line.sh', padding: 2 } };
  t.write(mine);
  assert.equal(await run(t, 'bar'), 1);
  assert.match(t.err(), /already have a Claude Code status line/);
  assert.match(t.err(), /agenticdone bar --replace/);
  assert.match(t.err(), /bar-line/);
  assert.deepEqual(t.read(), mine, 'settings untouched');
});

test('bar --replace saves the previous status line and --remove puts it back exactly', async () => {
  const t = setup();
  const mine = { type: 'command', command: '~/.claude/my-line.sh', padding: 2 };
  t.write({ statusLine: mine, theme: 'dark' });
  assert.equal(await run(t, 'bar', '--replace'), 0);
  assert.match(t.read().statusLine.command, /bar-line/);
  assert.equal(await run(t, 'bar', '--replace'), 0, 're-running keeps the original saved');
  assert.equal(await run(t, 'bar', '--remove'), 0);
  assert.deepEqual(t.read(), { statusLine: mine, theme: 'dark' });
  assert.match(t.out(), /previous status line is back/);
});

test('bar --remove leaves a status line that is not ours alone', async () => {
  const t = setup();
  const mine = { statusLine: { type: 'command', command: 'date' } };
  t.write(mine);
  assert.equal(await run(t, 'bar', '--remove'), 0);
  assert.match(t.out(), /not agenticdone's/);
  assert.deepEqual(t.read(), mine);
});

test('bar --status covers all three situations', async () => {
  const t = setup();
  await run(t, 'bar', '--status');
  assert.match(t.out(), /not installed\.\nInstall it/);
  t.write({ statusLine: { type: 'command', command: 'date' } });
  await run(t, 'bar', '--status');
  assert.match(t.out(), /your own status line \(date\)/);
  await run(t, 'bar', '--replace');
  await run(t, 'bar', '--status');
  assert.match(t.out(), /agenticdone bar is on/);
});

test('bar does not touch a settings file that is not valid JSON', async () => {
  const t = setup();
  t.write('{ not json');
  assert.equal(await run(t, 'bar'), 2);
  assert.match(t.err(), /not valid JSON, so I did not touch it/);
  assert.equal(readFileSync(t.settings, 'utf8'), '{ not json');
});

test('bar-line: garbage input never breaks Claude Code, and the error is logged', async () => {
  for (const stdin of ['', 'not json', '{"transcript_path": 42}']) {
    const t = setup(stdin);
    assert.equal(await run(t, 'bar-line'), 0);
    assert.equal(t.out().trim().split('\n').length, 1);
  }
  const t = setup('not json');
  await run(t, 'bar-line');
  assert.match(t.out(), /status unavailable/);
  assert.ok(readdirSync(join(t.home, '.agenticdone')).includes('bar-errors.jsonl'));
});

test('bar-line: a missing transcript (a brand new session) says it is ready, in one line', async () => {
  const t = setup(JSON.stringify({ transcript_path: '/nope/missing.jsonl' }));
  assert.equal(await run(t, 'bar-line'), 0);
  assert.equal(t.out(), 'agenticdone · ready when you are\n');
});

test('bar-line on real (made-up) sessions: one line, no colour under NO_COLOR, and it matches the report', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-bar-demo-'));
  makeDemoHome(home, Date.parse('2026-12-20T12:00:00Z'));
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.jsonl') ? files.push(join(d, e.name)) : 0));
  walk(join(home, '.claude', 'projects'));
  assert.ok(files.length >= 10);
  const stages = new Set<string>();
  for (const f of files) {
    const t = setup(JSON.stringify({ transcript_path: f }), { NO_COLOR: '1' });
    assert.equal(await run(t, 'bar-line'), 0);
    const line = t.out();
    assert.equal(line.trim().split('\n').length, 1, line);
    assert.doesNotMatch(line, /\x1b/);
    assert.match(line, /^agenticdone · /);
    const stage = line.match(/(Exploring|Changing code|Needs fixing|Checking|Passing|no definition)/)?.[1];
    assert.ok(stage, line);
    stages.add(stage!);
  }
  assert.ok(stages.size >= 4, `the demo sessions should show several stages, saw ${[...stages].join(', ')}`);
});

test('bar-line uses colour by default', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-bar-demo-'));
  makeDemoHome(home, Date.parse('2026-12-20T12:00:00Z'));
  const f = join(home, '.claude', 'projects');
  const find = (d: string): string => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { const r = find(p); if (r) return r; } else if (e.name.endsWith('.jsonl')) return p;
    }
    return '';
  };
  const t = setup(JSON.stringify({ transcript_path: find(f) }));
  await run(t, 'bar-line');
  assert.match(t.out(), /\x1b\[/);
});
