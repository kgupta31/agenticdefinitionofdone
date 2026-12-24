import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTestFile } from '../../src/changes/testfiles.ts';

test('common test file shapes across languages are recognised', () => {
  for (const p of ['src/a.test.ts', 'src/a.spec.js', 'tests/x.ts', 'test/x.ts', 'src/__tests__/a.ts', 'pkg/a_test.go', 'tests/test_a.py', 'pkg/test_a.py', 'src/FooTest.java', 'src/FooTests.cs', 'lib/a_test.rb', 'spec/a_spec.rb', 'src/user_test.js', 'src/a_spec.ts']) {
    assert.equal(isTestFile(p), true, p);
  }
});

test('ordinary source and look-alikes are not test files', () => {
  for (const p of ['src/a.ts', 'src/latest.ts', 'src/contest.ts', 'src/attest/a.ts', 'README.md', 'src/testing-utils.ts']) {
    assert.equal(isTestFile(p), false, p);
  }
});
