// When does a pipe stop hiding a command's exit status? Only when `pipefail` is really on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readClaudeCode } from '../src/readers/claude-code.ts';
import { classifyCommand, isMixed, printedExit, typecheckTool } from '../src/runs/classify.ts';
import { judgeSession } from '../src/verdict/engine.ts';
import { oneCommandLines } from './helpers/session-log.ts';

const verdictOf = (command: string, stdout = 'last line\n', isError = false) =>
  judgeSession(readClaudeCode(oneCommandLines('/home/dev/code/api', command, stdout, [], isError), '/x.jsonl'), [{ name: 'tests', check: 'test' }]).at(-1)!.verdict;

const hidden = (cmd: string) => {
  const info = classifyCommand(cmd);
  assert.equal(info.check, 'test', `${cmd}: not seen as a test run`);
  assert.equal(info.masked, true, `${cmd}: status should be hidden`);
};
const visible = (cmd: string) => {
  const info = classifyCommand(cmd);
  assert.equal(info.check, 'test', `${cmd}: not seen as a test run`);
  assert.equal(info.masked, false, `${cmd}: status should be visible`);
};

test('the word pipefail alone does not turn it on', () => {
  hidden('npm test | grep pipefail');
  hidden('npm test | tail # no pipefail here');
  hidden('echo pipefail; npm test | tail');
  hidden('echo "set -o pipefail"; npm test | tail');
  assert.equal(verdictOf('vitest run | grep pipefail'), 'unknown');
});

test('set turns pipefail on only when it runs before the test, in the same shell', () => {
  visible('set -o pipefail; npm test | tail');
  visible('set -euo pipefail\nnpm test 2>&1 | tail');
  visible('set -e -o pipefail && npm test | tail');
  visible('(set -o pipefail; npm test | tail)');
  visible('cd web && set -o pipefail && npm test | tee run.log | tail');
  hidden('npm test | tail; set -o pipefail');
  hidden('(set -o pipefail); npm test | tail');
  hidden('set -o pipefail | cat; npm test | tail');
});

test('set +o pipefail turns it back off', () => {
  hidden('set +o pipefail; npm test | tail');
  hidden('set -o pipefail; set +o pipefail; npm test | tail');
  assert.equal(verdictOf('set +o pipefail; vitest run | tail -3'), 'unknown');
});

test('pipefail does not help when something after the pipeline hides the status', () => {
  hidden('set -o pipefail; npm test | tail; echo done');
  hidden('set -o pipefail; npm test | tail || true');
  hidden('set -o pipefail; npm test | tail | cat &');
  visible('set -o pipefail; npm test | tail && echo ok');
  assert.equal(verdictOf('set -o pipefail; vitest run | tail -3; echo done'), 'unknown');
});

test('a command inside bash -c is read', () => {
  visible('bash -c "npm test"');
  visible('bash -o pipefail -c "npm test | tail"');
  visible("bash -eo pipefail -c 'npm test | tail'");
  visible('sh -c "set -o pipefail; npm test | tail"');
  visible('bash -lc "cd web && npm test"');
  hidden('bash -c "npm test | tail"');
  hidden('set -o pipefail; bash -c "npm test | tail"'); // a child shell does not inherit it
  hidden('bash -c "npm test; echo done"');
  hidden('bash -c "npm test" | tail');
  hidden('bash -c "npm test" || true');
  assert.equal(verdictOf('bash -o pipefail -c "vitest run | tail -3"'), 'backed');
  assert.equal(verdictOf('bash -c "vitest run"', 'Exit code 1\n', true), 'contradicted');
});

test('the other readings of a command also look inside bash -c', () => {
  assert.equal(isMixed('bash -c "npm test; sed -i s/a/b/ src/x.ts"'), true);
  assert.equal(typecheckTool('bash -c "tsc --noEmit"'), 'tsc');
});

test('a printed $? after a pipe is trusted only when pipefail is on', () => {
  assert.deepEqual(printedExit('set -o pipefail; npm test | tail; echo "exit: $?"', 'exit: 1\n'), { result: 'fail', source: 'printed' });
  assert.equal(printedExit('npm test | tail; echo "exit: $?"', 'exit: 0\n'), null);
  assert.equal(printedExit('set +o pipefail; npm test | tail; echo "exit: $?"', 'exit: 0\n'), null);
});

test('a && chain is hidden by whatever hides the status at the end of the chain', () => {
  hidden('npm test && echo ok; echo done');
  hidden('npm test && echo ok || true');
  hidden('npm test && npm run build\necho finished');
  hidden('npm test && echo ok &');
  hidden('set -o pipefail; npm test | tail && echo ok; echo done');
  hidden('bash -c "npm test && echo ok; echo done"');
  visible('npm test && echo ok');
  visible('npm test && echo ok\n');
  // A failing test skips the rest of the chain, so a later pipe cannot hide it.
  visible('npm test && git log --oneline | head -3');
  assert.equal(verdictOf('vitest run && echo ok; echo done'), 'unknown');
  assert.equal(verdictOf('vitest run && echo ok || true'), 'unknown');
});

test('a runner summary or a printed $? still settles a hidden && chain', () => {
  assert.equal(verdictOf('vitest run && echo ok; echo done', ' Test Files  2 passed (2)\n      Tests  9 passed (9)\n'), 'backed');
  assert.equal(verdictOf('vitest run && echo ok; echo "exit: $?"', 'exit: 1\n'), 'contradicted');
});
