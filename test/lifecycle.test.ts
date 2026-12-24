import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli/main.ts';
import { writeState } from '../src/state.ts';
import type { IO } from '../src/cli/io.ts';

const SELF = { node: 'node', script: '/opt/agenticdone.mjs' };
function setup() {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-life-'));
  let out = '';
  let err = '';
  const io: IO = { stdout: (s) => void (out += s), stderr: (s) => void (err += s), readStdin: async () => '', ask: async () => '', env: {}, home, cwd: home, isTTY: false, now: () => Date.parse('2026-12-20T12:00:00Z') };
  const settings = join(home, '.claude', 'settings.json');
  const write = (o: unknown) => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(settings, typeof o === 'string' ? o : JSON.stringify(o, null, 2));
  };
  const read = () => JSON.parse(readFileSync(settings, 'utf8'));
  return { io, home, settings, write, read, out: () => out, err: () => err, clear: () => void ((out = ''), (err = '')) };
}
const run = (t: ReturnType<typeof setup>, ...argv: string[]) => main(argv, t.io, SELF);

test('start turns on the bar and points at the optional guard', async () => {
  const t = setup();
  assert.equal(await run(t, 'start'), 0);
  assert.match(t.read().statusLine.command, /bar-line$/);
  assert.equal(t.read().hooks, undefined, 'the guard is not turned on unless asked');
  assert.match(t.out(), /agenticdone start --guard/);
});

test('start --guard turns on both, and start is safe to repeat', async () => {
  const t = setup();
  assert.equal(await run(t, 'start', '--guard'), 0);
  assert.equal(await run(t, 'start', '--guard'), 0);
  const s = t.read();
  assert.match(s.statusLine.command, /bar-line$/);
  assert.equal(s.hooks.Stop.length, 1, 'one guard hook, no duplicates');
});

test('start refuses to overwrite your own status line, exactly like bar', async () => {
  const t = setup();
  const mine = { statusLine: { type: 'command', command: 'date' } };
  t.write(mine);
  assert.equal(await run(t, 'start'), 1);
  assert.match(t.err(), /agenticdone start --replace/);
  assert.match(t.err(), /agenticdone remove/);
  assert.deepEqual(t.read(), mine);
});

test('remove takes out the bar and the guard together, with one backup of the state before', async () => {
  const t = setup();
  t.write({ permissions: { allow: ['Bash(ls)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } });
  await run(t, 'start', '--guard');
  t.clear();
  assert.equal(await run(t, 'remove'), 0);
  const after = t.read();
  assert.equal(after.statusLine, undefined);
  assert.deepEqual(after.permissions, { allow: ['Bash(ls)'] });
  assert.equal(after.hooks.Stop.length, 1);
  assert.match(JSON.stringify(after.hooks), /echo mine/);
  assert.doesNotMatch(JSON.stringify(after), /agenticdone|bar-line|guard-hook/);
  const backup = JSON.parse(readFileSync(t.settings + '.agenticdone-backup', 'utf8'));
  assert.ok(backup.statusLine && JSON.stringify(backup.hooks).includes('guard-hook'), 'the backup is the file as it was before remove');
  assert.match(t.out(), /Removed the status bar/);
  assert.match(t.out(), /Removed the live guard/);
  assert.match(t.out(), /Restart Claude Code/);
  assert.match(t.out(), /agenticdone start/);
});

test('remove puts back the status line you had before', async () => {
  const t = setup();
  const mine = { type: 'command', command: '~/.claude/my-line.sh', padding: 2 };
  t.write({ statusLine: mine, theme: 'dark' });
  await run(t, 'start', '--replace');
  t.clear();
  assert.equal(await run(t, 'remove'), 0);
  assert.deepEqual(t.read(), { statusLine: mine, theme: 'dark' });
  assert.match(t.out(), /previous status line is back/);
});

test('remove leaves a status line and hooks that are not ours alone', async () => {
  const t = setup();
  const mine = { statusLine: { type: 'command', command: 'date' }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  t.write(mine);
  assert.equal(await run(t, 'remove'), 0);
  assert.match(t.out(), /Nothing to remove/);
  assert.deepEqual(t.read(), mine);
  assert.equal(existsSync(t.settings + '.agenticdone-backup'), false, 'no backup when nothing changed');
});

test('remove with nothing installed and no settings file creates nothing', async () => {
  const t = setup();
  assert.equal(await run(t, 'remove'), 0);
  assert.match(t.out(), /Nothing to remove/);
  assert.equal(existsSync(t.settings), false);
});

test('remove twice: the second time says there is nothing left', async () => {
  const t = setup();
  await run(t, 'start');
  assert.equal(await run(t, 'remove'), 0);
  t.clear();
  assert.equal(await run(t, 'remove'), 0);
  assert.match(t.out(), /Nothing to remove/);
});

test('remove reminds you about a note that rules --write put in your instructions file', async () => {
  const t = setup();
  await run(t, 'start');
  writeState(t.home, { ...JSON.parse(readFileSync(join(t.home, '.agenticdone', 'state.json'), 'utf8')), rules: { 'CLAUDE.md': { installedAt: 1 } } });
  t.clear();
  await run(t, 'remove');
  assert.match(t.out(), /rules --remove/);
});

test('remove does not touch a settings file that is not valid JSON', async () => {
  const t = setup();
  t.write('{ not json');
  assert.equal(await run(t, 'remove'), 2);
  assert.match(t.err(), /did not touch it/);
  assert.equal(readFileSync(t.settings, 'utf8'), '{ not json');
});

test('the long-standing commands still work: bar --remove and guard --remove', async () => {
  const t = setup();
  await run(t, 'start', '--guard');
  assert.equal(await run(t, 'bar', '--remove'), 0);
  assert.equal(t.read().statusLine, undefined);
  assert.ok(JSON.stringify(t.read().hooks).includes('guard-hook'));
  assert.equal(await run(t, 'guard', '--remove'), 0);
  assert.equal(t.read().hooks, undefined);
});
