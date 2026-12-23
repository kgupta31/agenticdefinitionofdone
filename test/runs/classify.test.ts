import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyCommand, outcomeFromOutput, normalizeCommand } from '../../src/runs/classify.ts';
import type { Outcome } from '../../src/model/events.ts';

const cases: [string, Partial<ReturnType<typeof classifyCommand>>][] = [
  ['npm test', { check: 'test', masked: false, narrowed: false, watch: false }],
  ['pnpm test -- --run', { check: 'test' }],
  ['npm run test', { check: 'test' }],
  ['yarn test', { check: 'test' }],
  ['bun test', { check: 'test' }],
  ['npx vitest run', { check: 'test', watch: false }],
  ['pytest -q tests/', { check: 'test', narrowed: true }],
  ['pytest -q', { check: 'test', narrowed: false }],
  ['python -m pytest', { check: 'test' }],
  ['python3 -m unittest', { check: 'test' }],
  ['uv run pytest', { check: 'test' }],
  ['go test ./...', { check: 'test', narrowed: false }],
  ['cargo test', { check: 'test' }],
  ['make test', { check: 'test' }],
  ['node --test src/a.test.ts', { check: 'test', narrowed: true }],
  ['npx jest -t "login"', { check: 'test', narrowed: true }],
  ['pytest -k auth', { check: 'test', narrowed: true }],
  ['cd ~/code/api && npm test', { check: 'test', masked: false }],
  ['CI=1 npm test', { check: 'test' }],
  ['npm test 2>&1 | tail -20', { check: 'test', masked: true }],
  ['npm test || true', { check: 'test', masked: true }],
  ['npm test; echo done', { check: 'test', masked: true }],
  // Non-interactive shells (where agents run) make vitest run once, so only explicit watch counts.
  ['vitest', { check: 'test', watch: false }],
  ['npx vitest watch', { check: 'test', watch: true }],
  ['npx jest --watch', { check: 'test', watch: true }],
  ['npx tsc --noEmit', { check: 'typecheck' }],
  ['tsc -p . --noEmit', { check: 'typecheck' }],
  ['npm run typecheck', { check: 'typecheck' }],
  ['pnpm typecheck', { check: 'typecheck' }],
  ['mypy src', { check: 'typecheck' }],
  ['pyright', { check: 'typecheck' }],
  ['npm run build', { check: null }],
  ['ls tests', { check: null }],
  ['cat pytest.ini', { check: null }],
  ['git commit -m "make tests pass"', { check: null }],
  ['echo "npm test"', { check: null }],
  ['grep -r pytest .', { check: null }],
];

for (const [cmd, expected] of cases) {
  test(`classifyCommand: ${cmd}`, () => {
    const got = classifyCommand(cmd);
    for (const [k, v] of Object.entries(expected)) {
      assert.equal(got[k as keyof typeof got], v, `${k} for ${cmd}`);
    }
  });
}

const fallback: Outcome = { result: 'pass', source: 'exit' };

const outcomes: [string, Outcome['result'] | 'fallback'][] = [
  ['Tests: 3 failed, 39 passed, 42 total', 'fail'],
  ['Tests:       42 passed, 42 total', 'pass'],
  ['===== 42 passed in 1.20s =====', 'pass'],
  ['==== 1 failed, 41 passed in 1.3s ====', 'fail'],
  ['FAILED tests/test_auth.py::test_login - AssertionError', 'fail'],
  ['# tests 12\n# pass 12\n# fail 0', 'pass'],
  ['# tests 12\n# pass 11\n# fail 1', 'fail'],
  ['ok  \texample.com/api\t0.2s', 'pass'],
  ['--- FAIL: TestLogin (0.00s)\nFAIL\texample.com/api\t0.2s', 'fail'],
  ['test result: FAILED. 3 passed; 1 failed', 'fail'],
  ['test result: ok. 4 passed; 0 failed', 'pass'],
  ['Test Files  2 passed (2)\n     Tests  10 passed (10)', 'pass'],
  ['Test Files  1 failed | 1 passed (2)', 'fail'],
  ['compiling...\nall good', 'fallback'],
];

for (const [text, expected] of outcomes) {
  test(`outcomeFromOutput: ${JSON.stringify(text).slice(0, 50)}`, () => {
    const got = outcomeFromOutput(text, fallback);
    if (expected === 'fallback') assert.deepEqual(got, fallback);
    else {
      assert.equal(got.result, expected);
      assert.equal(got.source, 'summary');
    }
  });
}

test('normalizeCommand maps equivalent forms', () => {
  assert.equal(normalizeCommand('npm run test'), 'npm test');
  assert.equal(normalizeCommand('npm t'), 'npm test');
  assert.equal(normalizeCommand('cd api &&   npm   test'), 'npm test');
  assert.equal(normalizeCommand('pnpm run lint'), 'pnpm lint');
  assert.equal(normalizeCommand('yarn run typecheck'), 'yarn typecheck');
  assert.equal(normalizeCommand('npm run lint'), 'npm run lint');
});

// Regression cases found by auditing real (private) history structurally. Commands are synthetic.
import { mayRunTests } from '../../src/runs/classify.ts';

const realWorld: [string, string | null][] = [
  ['(npm test)', 'test'],
  ['(npx tsc --noEmit 2>&1)', 'typecheck'],
  ['. .venv/bin/activate && pytest -q', 'test'],
  ['source .venv/bin/activate && python -m pytest', 'test'],
  ['echo "--- unit" && npm test', 'test'],
  ['set -e; npm test', 'test'],
  ['cd "/home/dev/My Project" && npm test', 'test'],
  ['git add -A && git commit -m "tests pass"', null],
  ['cat > notes.txt <<EOF\n3 failed\nEOF', null],
  ['python3 - <<EOF\nprint("42 passed")\nEOF', null],
  ["sed -i '' 's/a/b/' src/x.ts", null],
];
for (const [cmd, expected] of realWorld) {
  test(`classifyCommand (real-world shape): ${cmd.split('\n')[0]}`, () => assert.equal(classifyCommand(cmd).check, expected));
}

const runners: [string, boolean][] = [
  ['./scripts/check.sh', true],
  ['bash scripts/run-tests.sh', true],
  ['node scripts/test-all.js', true],
  ['python tools/run_suite.py', true],
  ['npm run verify', true],
  ['make ci', true],
  ['cd api && ./run-tests', true],
  ['cat /tmp/out.log', false],
  ['cat > notes.txt <<EOF', false],
  ['python3 - <<EOF', false],
  ['python -c "print(1)"', false],
  ['node -e "console.log(1)"', false],
  ['grep -n passed log.txt', false],
  ['git stash', false],
  ['pkill -f server', false],
  ['sed -n 1,5p file', false],
  ['tail -1 out.txt', false],
  ['mkdir -p build', false],
  ['echo "42 passed"', false],
];
for (const [cmd, expected] of runners) {
  test(`mayRunTests: ${cmd}`, () => assert.equal(mayRunTests(cmd), expected));
}

test('loose summary look-alikes are not treated as results', () => {
  const fb = { result: 'pass' as const, source: 'exit' as const };
  assert.deepEqual(outcomeFromOutput('ok sure, done', fb), fb);
  assert.deepEqual(outcomeFromOutput('FAILED: could not connect', fb), fb);
  assert.deepEqual(outcomeFromOutput('there were 2 failures to load the page', fb), fb);
  assert.equal(outcomeFromOutput('ok  \texample.com/api\t(cached)', fb).source, 'summary');
  assert.equal(outcomeFromOutput('3 examples, 1 failure', fb).result, 'fail');
  assert.equal(outcomeFromOutput('  12 passing (40ms)\n  1 failing', fb).result, 'fail');
});

test('more runner summaries: pytest -q, unittest, colour codes, typecheckers', () => {
  const fb = { result: 'unknown' as const, source: 'none' as const };
  const r = (t: string, check?: 'test' | 'typecheck', tool?: string) => outcomeFromOutput(t, fb, check, tool).result;
  assert.equal(r('..........\n10 passed in 0.42s'), 'pass');
  assert.equal(r('..F.......\n1 failed, 9 passed in 0.50s'), 'fail');
  assert.equal(r('Ran 12 tests in 0.003s\n\nOK'), 'pass');
  assert.equal(r('Ran 12 tests in 0.003s\n\nFAILED (failures=2)'), 'fail');
  assert.equal(r('\x1b[32m Test Files \x1b[39m 2 passed (2)\n\x1b[2m      Tests \x1b[22m 10 passed (10)'), 'pass');
  assert.equal(r('src/a.ts(3,7): error TS2322: Type mismatch.', 'typecheck', 'tsc'), 'fail');
  assert.equal(r('', 'typecheck', 'tsc'), 'pass'); // tsc prints nothing on success
  assert.equal(r('Success: no issues found in 12 source files', 'typecheck', 'mypy'), 'pass');
  assert.equal(r('Found 3 errors in 2 files (checked 12 source files)', 'typecheck', 'mypy'), 'fail');
  assert.equal(r('0 errors, 0 warnings, 0 informations', 'typecheck', 'pyright'), 'pass');
  assert.equal(r('2 errors, 0 warnings, 0 informations', 'typecheck', 'pyright'), 'fail');
  assert.equal(r('', 'test', 'pytest'), 'unknown'); // empty output proves nothing for tests
});

test('vitest output cut by tail still has a readable summary', () => {
  const fb = { result: 'unknown' as const, source: 'none' as const };
  assert.equal(outcomeFromOutput('      Tests  10 passed (10)\n   Start at  10:00:00', fb).result, 'pass');
  assert.equal(outcomeFromOutput('      Tests  1 failed | 9 passed (10)', fb).result, 'fail');
  assert.equal(outcomeFromOutput('⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯\n', fb).result, 'fail');
  assert.deepEqual(outcomeFromOutput('Tests are useful (I think)', fb), fb);
});

import { isMixed } from '../../src/runs/classify.ts';
const mixed: [string, boolean][] = [
  ['npm test', false],
  ['npm test 2>&1 | tail -20', false],
  ['cd api && npm test > /dev/null', false],
  ['npm test && git status', false],
  ['npm test && git commit -m "x > y"', false],
  ['cp a.ts /tmp/a && sed -i "s/x/y/" a.ts && npx vitest run | grep FAIL; cp /tmp/a a.ts', true],
  ['git stash && npm test; git stash pop', true],
  ['npm test; npx vitest run src/a.test.ts', false], // two runs of the same code
  ['npm test; rm -f test.db', false],
  ['npm test; nohup npm run dev > dev.log 2>&1 &', false],
  ['npm test && echo "export const x = 1" > src/flag.ts', true],
  ["python3 - <<'EOF'\nopen('a','w')\nEOF\nnpm test", false], // edit, then test: a real run
  ['echo broken > src/a.ts && npm test', false],
  ['npm test && npm run typecheck', false], // different checks, each its own evidence
  ['npm test > out.txt; cp out.txt /tmp/', false],
  ['sed -i "s/x/y/" a.ts && npm test; git checkout a.ts', true],
  ['npm test | python3 -c "import sys; print(1)"', false],
];
for (const [cmd, expected] of mixed) test(`isMixed: ${cmd.split('\n')[0]}`, () => assert.equal(isMixed(cmd), expected));

const moreRunners: [string, string | null, boolean][] = [
  ['tox', 'test', false],
  ['tox -e py312', 'test', true],
  ['nox -s tests', 'test', true],
  ['vendor/bin/phpunit', 'test', false],
  ['./vendor/bin/pest --filter=Invoice', 'test', true],
  ['dotnet test', 'test', false],
  ['swift test', 'test', false],
  ['mix test test/notes_test.exs', 'test', true],
  ['bun test', 'test', false],
  ['bundle exec rake test', 'test', false],
  ['bin/rails test', 'test', false],
  ['ctest --output-on-failure', 'test', false],
  ['dotnet build', null, false],
  ['bun install', null, false],
];
for (const [cmd, check, narrowed] of moreRunners) {
  test(`classifyCommand (more runners): ${cmd}`, () => {
    const info = classifyCommand(cmd);
    assert.equal(info.check, check);
    if (check) assert.equal(info.narrowed, narrowed);
  });
}

test('a test run inside a shell loop or block is found', () => {
  assert.equal(classifyCommand('for i in 1 2 3; do npx vitest run; done').check, 'test');
  assert.equal(classifyCommand('if true; then npm test; fi').check, 'test');
  assert.equal(classifyCommand('python3 - <<EOF\nprint(1)\nEOF\nfor i in 1 2 3; do npx vitest run | grep Tests; done').check, 'test');
  assert.equal(classifyCommand('for f in a b; do echo $f; done').check, null);
});
