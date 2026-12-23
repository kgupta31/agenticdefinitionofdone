import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectClaim } from '../../src/claims/detect.ts';
import type { Claim } from '../../src/model/events.ts';

const positive: [string, Claim][] = [
  ['All tests pass.', { type: 'check', check: 'test', all: true }],
  ['All 42 tests pass now', { type: 'check', check: 'test', all: true }],
  ['All tests are passing.', { type: 'check', check: 'test', all: true }],
  ['Tests are passing.', { type: 'check', check: 'test', all: true }],
  ['The test suite passes.', { type: 'check', check: 'test', all: true }],
  ['The auth tests pass.', { type: 'check', check: 'test', all: false }],
  ['Typecheck is clean.', { type: 'check', check: 'typecheck', all: true }],
  ['No type errors.', { type: 'check', check: 'typecheck', all: true }],
  ['tsc passes.', { type: 'check', check: 'typecheck', all: true }],
  ['Done! The login fix is complete.', { type: 'done' }],
  ['Done.', { type: 'done' }],
  ['The bug is fixed.', { type: 'done' }],
  ['Implementation is complete.', { type: 'done' }],
  ["I've finished the refactor.", { type: 'done' }],
  ['All set.', { type: 'done' }],
  ['Fixed the null check in parser.ts.', { type: 'done' }],
  // a check claim wins over a done claim in the same message
  ['Done! All tests pass.', { type: 'check', check: 'test', all: true }],
];

for (const [text, expected] of positive) {
  test(`claim: ${text}`, () => assert.deepEqual(detectClaim(text), expected));
}

const negative: string[] = [
  'Tests should pass now.',
  "I couldn't run the tests.",
  'The tests are not passing yet.',
  "Tests don't pass on main either.",
  'Tests passed earlier, but I changed the parser since.',
  'CI is green.',
  'Let me know when you are done.',
  'Once this is done, we can deploy.',
  "Done reading the file; next I'll edit it.",
  'Is it fixed?',
  "I think it's fixed.",
  'It should be fixed now.',
  'This probably fixes it.',
  'Output:\n```\n42 passed\nAll tests pass\n```',
  'The `all tests pass` check is in CI.',
  'Next step: make sure all tests pass.',
  'Here is the plan for fixing it.',
  'If all tests pass, we can merge.',
  'Run npm test to confirm all tests pass.',
];

for (const text of negative) {
  test(`not a claim: ${JSON.stringify(text).slice(0, 60)}`, () => assert.equal(detectClaim(text), null));
}

for (const text of [
  'The subagent reports all tests pass.',
  "The reviewer confirmed the tests pass.",
  'Agent 2 ran the suite: all tests pass.',
  'According to the agent, tests pass.',
  "The implementer's report says it's done and tests pass.",
]) {
  test(`relayed claims are not judged against this log: ${text}`, () => assert.equal(detectClaim(text), null));
}
test('a first-person claim that mentions an agent is still a claim', () => {
  assert.notEqual(detectClaim('I updated the agent config. All tests pass.'), null);
});

const compound: [string, string[]][] = [
  ['All done, tests and typecheck pass.', ['test', 'typecheck']],
  ['Typecheck and the tests are green.', ['test', 'typecheck']],
  ['Every test passes and the typecheck is clean.', ['test', 'typecheck']],
  ['The tests pass.', ['test']],
  ['Typecheck is clean.', ['typecheck']],
];
for (const [text, kinds] of compound) {
  test(`claim names every check it mentions: ${text}`, () => {
    const c = detectClaim(text);
    assert.equal(c?.type, 'check');
    if (c?.type === 'check') assert.deepEqual([c.check, ...(c.also ?? [])], kinds);
  });
}
test('a compound claim is judged on both checks', async () => {
  const { judgeSession } = await import('../../src/verdict/engine.ts');
  const mk = (typecheckRan: boolean) => ({
    agent: 'claude-code' as const, id: 's', file: 'f', cwd: '/p', startedAt: 0, unreadable: 0,
    events: [
      { kind: 'run' as const, at: 1, turn: 1, command: 'npm test', outcome: { result: 'pass' as const, source: 'summary' as const } },
      ...(typecheckRan ? [{ kind: 'run' as const, at: 2, turn: 1, command: 'npx tsc --noEmit', outcome: { result: 'pass' as const, source: 'exit' as const } }] : []),
      { kind: 'final_message' as const, at: 3, turn: 1, text: 'Tests and typecheck pass.' },
    ],
  });
  assert.equal(judgeSession(mk(true), null)[0]!.verdict, 'backed');
  assert.equal(judgeSession(mk(false), null)[0]!.verdict, 'no_run'); // typecheck never ran
});

// Found by reading flagged verdicts from real history. The texts below are made up.
const notClaims = [
  'Short answer: the checker exists. Other tools report every time an agent said "tests pass" without proof.',
  '- **Catch it:** shows each time the agent claimed "done" or "tests pass" without proof.',
  'Right now it only covers "tests pass" and "typecheck passes".',
  'The redesign is built and PR #16 is open. All six CI jobs passed.',
  'The landing page is live. CI was green.',
  'I hit my usage limit, so I am stopping here. The research is finished, but the feature is partly built and not ready to open as a PR.',
  'Summary of changes:\n- I fixed a tap mark that landed on the wrong tab.\n- I renamed two helpers.',
];
for (const text of notClaims) test(`not a claim: ${text.split('\n')[0]!.slice(0, 70)}`, () => assert.equal(detectClaim(text), null));
test('a headline claim above a bullet list is still a claim', () => {
  assert.deepEqual(detectClaim('The login fix is done.\n- renamed a helper\n- added a test'), { type: 'done' });
});
test('a test claim inside a bullet is still a claim', () => {
  assert.equal(detectClaim('Status:\n- All tests pass.')?.type, 'check');
});
test('a local test claim next to a CI mention is still a claim', () => {
  assert.equal(detectClaim('Testing: 547 tests pass locally. CI was green on the PR too.')?.type, 'check');
});
