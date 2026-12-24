import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli/main.ts';
import type { IO } from '../src/cli/io.ts';

const fx = (p: string) => fileURLToPath(new URL(`./fixtures/${p}`, import.meta.url));
const NOW = Date.parse('2026-12-20T12:00:00Z');
const SELF = { node: '/usr/local/bin/node', script: '/opt/agenticdone/dist/agenticdone.mjs' };

function fakeIO(home: string, opts: { cwd?: string; stdin?: string; answers?: string[] } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const answers = [...(opts.answers ?? [])];
  const io: IO = {
    stdout: (s) => void out.push(s),
    stderr: (s) => void err.push(s),
    readStdin: async () => opts.stdin ?? '',
    ask: async () => answers.shift() ?? 'q',
    env: {},
    home,
    cwd: opts.cwd ?? home,
    isTTY: false,
    now: () => NOW,
  };
  return { io, out: () => out.join(''), err: () => err.join('') };
}

function homeWithSessions() {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-cli-'));
  const cc = join(home, '.claude/projects/-home-dev-code-api');
  const cx = join(home, '.codex/sessions/2026/12/12');
  mkdirSync(cc, { recursive: true });
  mkdirSync(cx, { recursive: true });
  for (const f of ['stale.jsonl', 'split-message.jsonl', 'exit-code.jsonl', 'background.jsonl']) copyFileSync(fx(`claude-code/${f}`), join(cc, f));
  for (const f of ['stale.jsonl', 'failed.jsonl']) copyFileSync(fx(`codex/${f}`), join(cx, f));
  return home;
}

const run = (argv: string[], io: IO) => main(argv, io, SELF);

test('report: prints the headline numbers and exits 0', async () => {
  const t = fakeIO(homeWithSessions());
  assert.equal(await run(['--days', '36500'], t.io), 0);
  assert.match(t.out(), /checked 6 agent sessions/);
  assert.match(t.out(), /Unverified or contradicted: 4 of 5 checkable claims/);
});

test('report --counts: numbers only', async () => {
  const t = fakeIO(homeWithSessions());
  assert.equal(await run(['--days', '36500', '--counts'], t.io), 0);
  const parsed = JSON.parse(t.out());
  assert.equal(parsed.sessions, 6);
  assert.ok(!/home\/dev|npm|pytest|tests pass/.test(t.out()));
});

test('report --json --all includes every claim', async () => {
  const t = fakeIO(homeWithSessions());
  await run(['--days', '36500', '--json', '--all'], t.io);
  assert.equal(JSON.parse(t.out()).claimsList.length, 6);
});

test('no transcripts: exit 3 and say where we looked', async () => {
  const t = fakeIO(mkdtempSync(join(tmpdir(), 'agenticdone-empty-')));
  assert.equal(await run([], t.io), 3);
  assert.match(t.err(), /no agent sessions found/);
  assert.match(t.err(), /\.claude[\\/]projects/);
  assert.match(t.err(), /--path/);
});

test('bad arguments: exit 2 with a helpful hint', async () => {
  const t = fakeIO('/nowhere');
  assert.equal(await run(['--dayz', '3'], t.io), 2);
  assert.match(t.err(), /Unknown option --dayz\. Did you mean --days\?/);
  const t2 = fakeIO('/nowhere');
  assert.equal(await run(['--days', 'abc'], t2.io), 2);
  assert.match(t2.err(), /whole number/);
  const t3 = fakeIO('/nowhere');
  assert.equal(await run(['--agent', 'cursor'], t3.io), 2);
});

test('--help and --version', async () => {
  const t = fakeIO('/nowhere');
  assert.equal(await run(['--help'], t.io), 0);
  assert.match(t.out(), /Nothing leaves your computer/);
  const v = fakeIO('/nowhere');
  await run(['--version'], v.io);
  assert.match(v.out(), /^agenticdone \d/);
});

function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'agenticdone-proj-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

test('init: shows, writes, and never overwrites', async () => {
  const root = project({ 'package.json': JSON.stringify({ scripts: { test: 'vitest run', typecheck: 'tsc --noEmit', lint: 'eslint .' } }) });
  const show = fakeIO('/nowhere', { cwd: root });
  assert.equal(await run(['init'], show.io), 0);
  assert.match(show.out(), /tests\s+npm test\s+required/);
  assert.match(show.out(), /lint\s+npm run lint\s+off/);
  assert.equal(existsSync(join(root, '.agenticdone.json')), false);

  const write = fakeIO('/nowhere', { cwd: root });
  assert.equal(await run(['init', '--write'], write.io), 0);
  const saved = JSON.parse(readFileSync(join(root, '.agenticdone.json'), 'utf8'));
  assert.deepEqual(saved.done[0], { name: 'tests', run: 'npm test', check: 'test', source: 'scan' });

  const again = fakeIO('/nowhere', { cwd: root });
  assert.equal(await run(['init', '--write'], again.io), 1);
  assert.match(again.out(), /already exists, so I left it alone/);
});

test('init: explains what to do when nothing is found', async () => {
  const t = fakeIO('/nowhere', { cwd: project({ 'README.md': 'hi' }) });
  assert.equal(await run(['init'], t.io), 0);
  assert.match(t.out(), /could not find how this project runs its tests/);
});

test('rules: write adds one managed block; remove takes only that block out', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-home-'));
  const root = project({ 'package.json': JSON.stringify({ scripts: { test: 'jest' } }), 'CLAUDE.md': '# My project\n\nUse tabs.\n' });
  const w = fakeIO(home, { cwd: root });
  assert.equal(await run(['rules', '--write'], w.io), 0);
  const text = readFileSync(join(root, 'CLAUDE.md'), 'utf8');
  assert.match(text, /^# My project\n\nUse tabs\.\n\n<!-- agenticdone:rules start/);
  assert.match(text, /run `npm test`/);
  // writing twice does not duplicate
  await run(['rules', '--write'], fakeIO(home, { cwd: root }).io);
  assert.equal(readFileSync(join(root, 'CLAUDE.md'), 'utf8').split('agenticdone:rules start').length, 2);
  assert.ok(JSON.parse(readFileSync(join(home, '.agenticdone/state.json'), 'utf8')).rules);
  const r = fakeIO(home, { cwd: root });
  assert.equal(await run(['rules', '--remove'], r.io), 0);
  assert.equal(readFileSync(join(root, 'CLAUDE.md'), 'utf8'), '# My project\n\nUse tabs.\n');
});

test('guard: install keeps other settings; remove takes out only agenticdone; status reports', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-home-'));
  mkdirSync(join(home, '.claude'));
  const settings = join(home, '.claude/settings.json');
  writeFileSync(settings, JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'check.sh' }] }] } }, null, 2));

  assert.equal(await run(['guard'], fakeIO(home).io), 0);
  let s = JSON.parse(readFileSync(settings, 'utf8'));
  assert.equal(s.model, 'x');
  assert.equal(s.hooks.Stop.length, 2);
  assert.match(s.hooks.Stop[1].hooks[0].command, /agenticdone\.mjs guard-hook --mode nudge$/);
  assert.ok(existsSync(settings + '.agenticdone-backup'));

  // installing twice does not add a second entry
  await run(['guard', '--mode', 'warn'], fakeIO(home).io);
  s = JSON.parse(readFileSync(settings, 'utf8'));
  assert.equal(s.hooks.Stop.length, 2);
  assert.match(s.hooks.Stop[1].hooks[0].command, /--mode warn$/);

  // the user edits other settings after installing
  s.theme = 'dark';
  writeFileSync(settings, JSON.stringify(s));

  const st = fakeIO(home);
  await run(['guard', '--status'], st.io);
  assert.match(st.out(), /agenticdone guard is on .*mode: warn/);

  assert.equal(await run(['guard', '--remove'], fakeIO(home).io), 0);
  s = JSON.parse(readFileSync(settings, 'utf8'));
  assert.deepEqual(s, { model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'check.sh' }] }] }, theme: 'dark' });
});

test('guard: refuses to touch an invalid settings file', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-home-'));
  mkdirSync(join(home, '.claude'));
  writeFileSync(join(home, '.claude/settings.json'), '{ broken');
  const t = fakeIO(home);
  assert.equal(await run(['guard'], t.io), 2);
  assert.match(t.err(), /not valid JSON, so I did not touch it/);
  assert.equal(readFileSync(join(home, '.claude/settings.json'), 'utf8'), '{ broken');
});

const hookInput = (extra: object) => JSON.stringify({ session_id: 's', transcript_path: fx('claude-code/stale.jsonl'), stop_hook_active: false, ...extra });

test('guard-hook: an unbacked claim is sent back once, with the exact commands', async () => {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-home-'));
  const t = fakeIO(home, { stdin: hookInput({ last_assistant_message: 'All tests pass.' }) });
  assert.equal(await run(['guard-hook', '--mode', 'nudge'], t.io), 0);
  const out = JSON.parse(t.out());
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /you said that the tests pass, but src\/auth\.ts changed after the last passing `npm test`/);
  assert.match(out.reason, /Run `npm test` now/);
  assert.match(out.reason, /Do not change or skip tests/);
});

test('guard-hook: the final message comes from the hook input, not the transcript', async () => {
  const t = fakeIO(mkdtempSync(join(tmpdir(), 'h-')), { stdin: hookInput({ last_assistant_message: 'I looked at the code and left notes.' }) });
  await run(['guard-hook'], t.io);
  assert.equal(t.out(), ''); // no claim → no action
});

test('guard-hook: second stop in the same turn is always allowed (no loops)', async () => {
  const t = fakeIO(mkdtempSync(join(tmpdir(), 'h-')), { stdin: hookInput({ stop_hook_active: true, last_assistant_message: 'All tests pass.' }) });
  assert.equal(await run(['guard-hook'], t.io), 0);
  assert.equal(t.out(), '');
});

test('guard-hook: warn mode only shows a message', async () => {
  const t = fakeIO(mkdtempSync(join(tmpdir(), 'h-')), { stdin: hookInput({ last_assistant_message: 'All tests pass.' }) });
  await run(['guard-hook', '--mode', 'warn'], t.io);
  const out = JSON.parse(t.out());
  assert.equal(out.decision, undefined);
  assert.match(out.systemMessage, /agenticdone: you said/);
});

test('guard-hook: fails open on garbage input and logs the error', async () => {
  const home = mkdtempSync(join(tmpdir(), 'h-'));
  const t = fakeIO(home, { stdin: '{not json' });
  assert.equal(await run(['guard-hook'], t.io), 0);
  assert.equal(t.out(), '');
  assert.ok(existsSync(join(home, '.agenticdone/guard-errors.jsonl')));
});

test('label: records answers by id only and summarises counts', async () => {
  const home = homeWithSessions();
  const t = fakeIO(home, { answers: ['r', 'w', 'x', 's', 'q'] });
  assert.equal(await run(['label', '--days', '36500'], t.io), 0);
  const lines = readFileSync(join(home, '.agenticdone/labels.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.answer), ['right', 'wrong', 'unsure']);
  for (const l of lines) assert.deepEqual(Object.keys(l).sort(), ['answer', 'at', 'id', 'verdict']);
  const s = fakeIO(home);
  await run(['label', '--summary', '--json'], s.io);
  assert.equal(JSON.parse(s.out()).labelled, 3);
  const plain = fakeIO(home);
  await run(['label', '--summary'], plain.io);
  assert.match(plain.out(), /You have marked 3 verdicts\./);
  assert.match(plain.out(), /Mark at least 10 flagged verdicts/);
});

test('report shows the before/after line once a fix is installed', async () => {
  const home = homeWithSessions();
  mkdirSync(join(home, '.agenticdone'));
  writeFileSync(join(home, '.agenticdone/state.json'), JSON.stringify({ rules: { '/x/CLAUDE.md': { installedAt: Date.parse('2026-12-13T12:00:00Z') } } }));
  const t = fakeIO(home);
  await run(['--days', '36500'], t.io);
  assert.match(t.out(), /Since your fix \(Dec 13\): \d+\/\d+ unbacked, before it: \d+\/\d+/);
});

test('nothing in the pipeline touches the network (runtime)', async () => {
  const net = (await import('node:net')).default;
  const http = (await import('node:http')).default;
  const https = (await import('node:https')).default;
  const dns = (await import('node:dns')).default;
  const saved = { connect: net.Socket.prototype.connect, req: http.request, sreq: https.request, lookup: dns.lookup, fetch: globalThis.fetch };
  const boom = () => {
    throw new Error('network use is not allowed');
  };
  net.Socket.prototype.connect = boom as never;
  http.request = boom as never;
  https.request = boom as never;
  dns.lookup = boom as never;
  globalThis.fetch = boom as never;
  try {
    const home = homeWithSessions();
    assert.equal(await run(['--days', '36500'], fakeIO(home).io), 0);
    assert.equal(await run(['--days', '36500', '--counts'], fakeIO(home).io), 0);
  } finally {
    net.Socket.prototype.connect = saved.connect;
    http.request = saved.req;
    https.request = saved.sreq;
    dns.lookup = saved.lookup;
    globalThis.fetch = saved.fetch;
  }
});

test('no source file imports a network module or calls fetch (static)', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const src = fileURLToPath(new URL('../src', import.meta.url));
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts')) files.push(p);
    }
  };
  walk(src);
  assert.ok(files.length > 10);
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!/from ['"]node:(net|http|https|http2|dns|tls|dgram)['"]/.test(text), `${f} imports a network module`);
    assert.ok(!/\bfetch\(/.test(text), `${f} calls fetch`);
  }
});

test('colour: NO_COLOR wins, FORCE_COLOR turns it on, otherwise only on a terminal', async () => {
  const { useColor } = await import('../src/commands/report.ts');
  const io = (env: Record<string, string>, isTTY: boolean) => ({ ...fakeIO('/x').io, env, isTTY });
  assert.equal(useColor(io({}, false)), false);
  assert.equal(useColor(io({}, true)), true);
  assert.equal(useColor(io({ TERM: 'dumb' }, true)), false);
  assert.equal(useColor(io({ FORCE_COLOR: '1' }, false)), true);
  assert.equal(useColor(io({ FORCE_COLOR: '0' }, true)), true);
  assert.equal(useColor(io({ FORCE_COLOR: '1', NO_COLOR: '1' }, true)), false);
});

test('rules finds the slips of a project reached through a linked folder, and shows ~ paths', { skip: process.platform === 'win32' ? 'symlinks need admin rights on Windows' : false }, async () => {
  const { symlinkSync, realpathSync } = await import('node:fs');
  const home = homeWithSessions();
  // sessions recorded in /home/dev/code/api; give the project a real folder reached via a link
  const real = mkdtempSync(join(tmpdir(), 'agenticdone-real-'));
  writeFileSync(join(real, 'package.json'), JSON.stringify({ scripts: { test: 'jest' } }));
  const link = join(home, 'linked-project');
  symlinkSync(real, link);
  const { realPath, tidyPath } = await import('../src/commands/report.ts');
  assert.equal(realPath(link), realpathSync(real));
  assert.equal(tidyPath(join(home, 'a', 'CLAUDE.md'), home), '~/a/CLAUDE.md');
  assert.equal(tidyPath('/elsewhere/CLAUDE.md', home), '/elsewhere/CLAUDE.md');
  const t = fakeIO(home, { cwd: link });
  await run(['rules'], t.io);
  assert.match(t.out(), /To add this to ~\/linked-project\/CLAUDE\.md/);
});

test('demo: real report on made-up data, clearly labelled, nothing left behind', async () => {
  const { readdirSync } = await import('node:fs');
  const before = readdirSync(tmpdir()).filter((f) => f.startsWith('agenticdone-demo-')).length;
  const t = fakeIO('/nowhere');
  assert.equal(await run(['demo'], t.io), 0);
  assert.match(t.out(), /^agenticdone demo · made-up sessions/);
  assert.match(t.out(), /checked 20 agent sessions/);
  assert.match(t.out(), /Unverified or contradicted: \d+ of \d+ checkable claims \(\d+%\)/);
  assert.match(t.out(), /Re-run now:  cd '?~[\\/]code[\\/]/);
  assert.match(t.out(), /That was made-up data/);
  assert.ok(!t.out().includes(tmpdir()), 'no temp paths in the output');
  assert.equal(readdirSync(tmpdir()).filter((f) => f.startsWith('agenticdone-demo-')).length, before);
  const j = fakeIO('/nowhere');
  await run(['demo', '--json'], j.io);
  assert.equal(JSON.parse(j.out()).sessions.total, 20);
});

test('guard-hook also reads a Codex log (handler only; installing into Codex is manual)', async () => {
  const codexFile = fx('codex/failed.jsonl');
  const t = fakeIO(mkdtempSync(join(tmpdir(), 'h-')), { stdin: JSON.stringify({ transcript_path: codexFile, stop_hook_active: false, last_assistant_message: 'All tests pass now.' }) });
  assert.equal(await run(['guard-hook'], t.io), 0);
  const out = JSON.parse(t.out());
  assert.equal(out.decision, 'block');
  assert.match(out.reason, /the last `npm test` failed/);
  // a second stop in the same turn is always allowed, for Codex too
  const again = fakeIO(mkdtempSync(join(tmpdir(), 'h-')), { stdin: JSON.stringify({ transcript_path: codexFile, stop_hook_active: true, last_assistant_message: 'All tests pass now.' }) });
  await run(['guard-hook'], again.io);
  assert.equal(again.out(), '');
});

test('label summary: precision per verdict and against the 90% target', async () => {
  const { labelSummary } = await import('../src/commands/label.ts');
  const mk = (n: number, verdict: string, answer: 'right' | 'wrong' | 'unsure', from = 0) =>
    Array.from({ length: n }, (_, i) => ({ id: `${verdict}${answer}${from + i}`, verdict, answer, at: 1 }));
  const met = labelSummary([...mk(9, 'stale', 'right'), ...mk(1, 'stale', 'wrong'), ...mk(2, 'contradicted', 'right'), ...mk(1, 'backed', 'unsure')]);
  assert.match(met, /unverified \(code changed after\)\s+90% right \(9 of 10\)/);
  assert.match(met, /Flagged verdicts overall: 92% right \(11 of 12\)\. Target: 90%\. Met\./);
  const missed = labelSummary([...mk(7, 'stale', 'right'), ...mk(5, 'stale', 'wrong')]);
  assert.match(missed, /58% right \(7 of 12\)\. Target: 90%\. Not met yet/);
  // a later answer to the same claim replaces the earlier one
  const changed = labelSummary([{ id: 'a', verdict: 'stale', answer: 'wrong', at: 1 }, { id: 'a', verdict: 'stale', answer: 'right', at: 2 }]);
  assert.match(changed, /100% right \(1 of 1\)/);
});
