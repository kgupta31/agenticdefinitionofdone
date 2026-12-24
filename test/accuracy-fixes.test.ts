// Accuracy fixes from a real-usage report: no false "stale", fewer "could not check", a better
// definition of done, honest scope. Each test pins one behaviour with a real assertion.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readClaudeCode } from '../src/readers/claude-code.ts';
import { readCodex } from '../src/readers/codex.ts';
import { judgeSession, judgeNow, isCheckScript } from '../src/verdict/engine.ts';
import { classifyCommand, isMixed, printedExit } from '../src/runs/classify.ts';
import { isRelevantChange } from '../src/changes/relevant.ts';
import { buildProfile } from '../src/project/profile.ts';
import { proposeChecklist } from '../src/commands/init.ts';
import { main } from '../src/cli/main.ts';
import type { IO } from '../src/cli/io.ts';
import { oneCommandLines } from './helpers/session-log.ts';
import type { ChecklistItem, Event, Session } from '../src/model/events.ts';

const CWD = '/home/dev/code/api';
const both: ChecklistItem[] = [{ name: 'tests', check: 'test' }, { name: 'typecheck', check: 'typecheck' }];

/** A one-command Claude Code session: the agent edits files and checks in a single shell command, then says done. */
function oneCommand(command: string, stdout: string, changed: string[], isError = false) {
  return readClaudeCode(oneCommandLines(CWD, command, stdout, changed, isError), '/x.jsonl');
}
const verdictOf = (s: Session) => judgeSession(s, [{ name: 'tests', check: 'test' }]).at(-1)!.verdict;

// 1. Edit and check in one command ----------------------------------------------------------------

test('edit then check in one command is backed, not stale', () => {
  const s = oneCommand('sed -i "" s/a/b/ src/x.ts && vitest run', ' Test Files  2 passed (2)\n      Tests  9 passed (9)', [`${CWD}/src/x.ts`]);
  const kinds = s.events.map((e) => e.kind);
  assert.deepEqual(kinds.slice(0, 2), ['change', 'run'], 'the change is recorded before the run that saw it');
  assert.equal(verdictOf(s), 'backed');
});

test('check then edit in one command is still never counted as backed', () => {
  const s = oneCommand('vitest run && sed -i "" s/a/b/ src/x.ts', ' Test Files  2 passed (2)\n      Tests  9 passed (9)', [`${CWD}/src/x.ts`]);
  assert.notEqual(verdictOf(s), 'backed', 'the run cannot vouch for code edited after it');
});

test('a real edit after the command is still stale', () => {
  const s = oneCommand('vitest run', ' Test Files  2 passed (2)\n      Tests  9 passed (9)', []);
  const events: Event[] = [...s.events.slice(0, -1), { kind: 'change', at: s.events.at(-1)!.at - 1, turn: 1, path: `${CWD}/src/y.ts`, netEffect: true, source: 'edit_tool' }, s.events.at(-1)!];
  assert.equal(verdictOf({ ...s, events }), 'stale');
});

// 2. Pipes and printed exit status ----------------------------------------------------------------

test('a visible exit status the command printed settles a piped run', () => {
  assert.deepEqual(printedExit('npm test; echo "exit: $?"', 'noise\nexit: 0\n'), { result: 'pass', source: 'printed' });
  assert.equal(printedExit('npm test; echo "EXIT=1"', 'EXIT=1\n'), null, 'a hard-coded echo is not an exit status');
  assert.deepEqual(printedExit('npm test | tail -5; echo "exit: ${PIPESTATUS[0]}"', 'tail\nexit: 1\n'), { result: 'fail', source: 'printed' });
});

test('a bare $? after a pipe is the pipe\'s last step, so it is never trusted', () => {
  assert.equal(printedExit('npm test | tail -5; echo "exit: $?"', 'exit: 0\n'), null);
  assert.equal(printedExit('npm test', 'exit: 0\n'), null, 'text that looks like a status in output of a command that never printed one');
});

test('a piped run with a printed exit status is judged, not "could not check"', () => {
  const s = oneCommand('vitest run | tail -3; echo "exit: ${PIPESTATUS[0]}"', 'last line\nexit: 0\n', []);
  assert.equal(verdictOf(s), 'backed');
  const f = oneCommand('vitest run | tail -3; echo "exit: ${PIPESTATUS[0]}"', 'last line\nexit: 2\n', []);
  assert.equal(verdictOf(f), 'contradicted');
});

test('without any visible status a piped run is still "could not check"', () => {
  assert.equal(verdictOf(oneCommand('vitest run | tail -3', 'last line\n', [])), 'unknown');
});

test('pipefail makes a pipe stop hiding the status', () => {
  assert.equal(classifyCommand('npm test | tail').masked, true);
  assert.equal(classifyCommand('set -o pipefail; npm test | tail').masked, false);
  assert.equal(verdictOf(oneCommand('set -o pipefail; vitest run | tail -3', 'last line\n', [])), 'backed');
});

test('the Codex reader also trusts a printed exit status', () => {
  const rec = (payload: object) => JSON.stringify({ timestamp: '2026-12-16T12:00:00.000Z', type: 'response_item', payload });
  const s = readCodex(
    [
      JSON.stringify({ timestamp: '2026-12-16T12:00:00.000Z', type: 'session_meta', payload: { id: 'c', cwd: CWD } }),
      rec({ type: 'function_call', name: 'shell', call_id: 'c1', arguments: JSON.stringify({ command: ['bash', '-lc', 'vitest run | tail -3; echo "exit: ${PIPESTATUS[0]}"'] }) }),
      rec({ type: 'function_call_output', call_id: 'c1', output: JSON.stringify({ output: 'x\nexit: 0\n', metadata: { exit_code: 0 } }) }),
    ],
    '/c.jsonl',
  );
  const run = s.events.find((e) => e.kind === 'run');
  assert.ok(run && run.kind === 'run');
  assert.equal(run.outcome.source, 'printed');
});

// 3. CI-config edits don't invalidate a test run --------------------------------------------------

test('editing CI or editor config is not editing the code that was tested', () => {
  assert.equal(isRelevantChange(`${CWD}/.github/workflows/ci.yml`, CWD), false);
  assert.equal(isRelevantChange(`${CWD}/.vscode/settings.json`, CWD), false);
  assert.equal(isRelevantChange(`${CWD}/src/app.ts`, CWD), true);
  assert.equal(isRelevantChange(`${CWD}/package.json`, CWD), true, 'package scripts can change what a check does');
});

// 4. Tests run through a helper script -----------------------------------------------------------

test('a run of a helper script named like a check is "could not check", never "never ran"', () => {
  assert.equal(isCheckScript('./scripts/run-tests.sh'), true);
  assert.equal(isCheckScript('bash ci/verify.sh && echo ok'), true);
  assert.equal(isCheckScript('python tools/check_all.py'), true);
  assert.equal(isCheckScript('./scripts/deploy.sh'), false);
  assert.equal(isCheckScript('npm test'), false);
  const run: Event = { kind: 'run', at: 1, turn: 1, command: './scripts/run-tests.sh', outcome: { result: 'pass', source: 'exit' } };
  const s: Session = { agent: 'claude-code', id: 's', file: '/x', cwd: CWD, startedAt: 0, unreadable: 0, events: [run] };
  const j = judgeNow(s, both);
  assert.equal(j[0]!.result, 'unknown');
  assert.equal(j[0]!.why, 'script');
  const none: Session = { ...s, events: [{ ...run, command: 'ls' }] };
  assert.equal(judgeNow(none, both)[0]!.result, 'no_run');
});

// 5. init learns what CI runs and the composite scripts ------------------------------------------

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'agenticdone-init-'));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

test('init requires lint and build when CI runs them, and keeps them off when it does not', () => {
  const scripts = { test: 'vitest run', typecheck: 'tsc --noEmit', lint: 'eslint .', build: 'tsc -p .' };
  const withCi = project({ 'package.json': JSON.stringify({ scripts }), '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: npm ci\n      - run: npm run lint\n      - run: npm run typecheck\n      - run: npm test\n' });
  const a = proposeChecklist(withCi, buildProfile(withCi));
  assert.equal(a.find((i) => i.name === 'lint')!.off, undefined, 'CI runs lint, so it is required');
  assert.equal(a.find((i) => i.name === 'build')!.off, true, 'CI does not run build, so it is listed but off');
  const noCi = project({ 'package.json': JSON.stringify({ scripts }) });
  assert.equal(proposeChecklist(noCi, buildProfile(noCi)).find((i) => i.name === 'lint')!.off, true);
});

test('init lists composite and check-like scripts, required only when CI runs them', () => {
  const root = project({
    'package.json': JSON.stringify({ scripts: { test: 'vitest run', verify: 'npm run lint && npm test', 'check:migrations': 'node scripts/m.mjs', smoke: 'node scripts/smoke.mjs', lint: 'eslint .' } }),
    '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: npm run verify\n      - run: npm run check:migrations\n',
  });
  const items = proposeChecklist(root, buildProfile(root));
  const by = (n: string) => items.find((i) => i.name === n);
  assert.ok(by('verify') && by('verify')!.off === undefined, 'verify is run by CI');
  assert.ok(by('check:migrations') && by('check:migrations')!.off === undefined);
  assert.ok(by('smoke') && by('smoke')!.off === true, 'smoke is defined but CI does not run it');
});

// 6 & 7. Report scope, dates, wording ------------------------------------------------------------

function world() {
  const home = mkdtempSync(join(tmpdir(), 'agenticdone-world-'));
  const proj = join(home, 'proj');
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
  const dir = join(home, '.claude', 'projects', 'p');
  mkdirSync(dir, { recursive: true });
  const claim = (id: string, iso: string) => [
    { type: 'user', message: { role: 'user', content: 'go' }, timestamp: iso, sessionId: id, cwd: proj },
    { type: 'assistant', message: { id: `${id}a`, role: 'assistant', content: [{ type: 'text', text: 'Done. All tests pass.' }], stop_reason: 'end_turn' }, timestamp: iso, sessionId: id },
  ];
  // One session whose file is fresh but holds a claim from 10 days ago and one from today.
  const lines = [...claim('old', '2026-12-10T12:00:00.000Z'), ...claim('new', '2026-12-20T11:00:00.000Z')].map((l) => JSON.stringify(l)).join('\n');
  writeFileSync(join(dir, 'mixed.jsonl'), lines + '\n');
  let out = '';
  let err = '';
  const io: IO = { stdout: (s) => void (out += s), stderr: (s) => void (err += s), readStdin: async () => '', ask: async () => '', env: { NO_COLOR: '1' }, home, cwd: home, isTTY: false, now: () => Date.parse('2026-12-20T12:00:00Z') };
  return { io, proj, out: () => out, err: () => err };
}
const SELF = { node: 'node', script: 'x.mjs' };

test('--days filters by when the claim was made, not by when the file was written', async () => {
  const w = world();
  assert.equal(await main(['--days', '1', '--json'], w.io, SELF), 0);
  assert.equal(JSON.parse(w.out()).claims, 1, 'only the claim made today');
});

test('"1 day", not "1 days"', async () => {
  const w = world();
  await main(['--days', '1'], w.io, SELF);
  assert.match(w.out(), /from the last day\b/);
  assert.doesNotMatch(w.out(), /1 days/);
});

test('--project with a folder that does not exist says so instead of "checked 0 sessions"', async () => {
  const w = world();
  const code = await main(['--project', '/nonexistent/agenticdone-nope'], w.io, SELF);
  assert.notEqual(code, 0);
  assert.match(w.err(), /does not exist/);
  assert.doesNotMatch(w.out(), /checked 0/);
});

test('the report says when it covers several projects, and how to narrow it', async () => {
  const w = world();
  const other = join(w.io.home, 'other');
  mkdirSync(other);
  const dir = join(w.io.home, '.claude', 'projects', 'q');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'b.jsonl'), JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' }, timestamp: '2026-12-20T11:00:00.000Z', sessionId: 'b', cwd: other }) + '\n');
  await main([], w.io, SELF);
  assert.match(w.out(), /across 2 projects/);
  assert.match(w.out(), /--project \./);
});

test('one set of verdict words: Contradicted, Unverified, Could not check, Backed', async () => {
  const w = world();
  await main(['--all'], w.io, SELF);
  assert.doesNotMatch(w.out(), /Not backed/);
});

test('creating a branch after a check does not make the check unreadable; restoring files still does', () => {
  assert.equal(isMixed('npm test && git checkout -b feature/x && git add -A && git commit -m wip'), false);
  assert.equal(isMixed('npm test && git switch -c feature/x'), false);
  assert.equal(isMixed('npm test && git checkout -- src/a.ts'), true);
  assert.equal(isMixed('npm test && git stash pop'), true);
});
