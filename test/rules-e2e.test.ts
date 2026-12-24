// End to end: a real-shaped project with rules tied to files, judged through the real CLI entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli/main.ts';
import type { IO } from '../src/cli/io.ts';
import { oneCommandLines } from './helpers/session-log.ts';

const SELF = { node: 'node', script: 'x.mjs' };
const PASS = ' Tests  9 passed (9)';
const RULES = {
  version: 1,
  done: [
    { name: 'tests', run: 'npm test' },
    { name: 'migrations', run: 'npm run check:migrations', when: { changed: ['db/**'] } },
    { name: 'tests accompany code', also: 'test-file-changed', when: { changed: ['src/**'] } },
  ],
};

type Variant = 'code+test' | 'migration' | 'code-only';
const EDITS: Record<Variant, string[]> = {
  'code+test': ['src/a.ts', 'src/a.test.ts'],
  migration: ['db/001.sql'],
  'code-only': ['src/a.ts'],
};

/** Build a project under the repo (never the system temp folder, which counts as scratch) and run one session through main(). */
async function run(variant: Variant, config: string | null, extra: string[] = []) {
  // Not under the system temp folder: the tool treats that as scratch space, never as a project.
  const dir = mkdtempSync(join(fileURLToPath(new URL('..', import.meta.url)), '.test-tmp-'));
  try {
    const proj = join(dir, 'proj');
    for (const d of ['src', 'db']) mkdirSync(join(proj, d), { recursive: true });
    writeFileSync(join(proj, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', 'check:migrations': 'node check.mjs' } }));
    writeFileSync(join(proj, 'db', '001.sql'), 'select 1;\n');
    writeFileSync(join(proj, 'src', 'a.ts'), 'export const a = 1;\n');
    writeFileSync(join(proj, 'src', 'a.test.ts'), '// test\n');
    if (config !== null) writeFileSync(join(proj, '.agenticdone.json'), config);
    const logs = join(dir, 'home', '.claude', 'projects', 'p');
    mkdirSync(logs, { recursive: true });
    // Absolute paths go into JSON text; JSON.stringify escapes Windows backslashes.
    const changed = EDITS[variant].map((f) => join(proj, f));
    writeFileSync(join(logs, 's.jsonl'), oneCommandLines(proj, 'npm test', PASS, changed, false, 'I have finished the work. It is done.').join('\n') + '\n');
    let out = '';
    let err = '';
    const io: IO = { stdout: (s) => void (out += s), stderr: (s) => void (err += s), readStdin: async () => '', ask: async () => '', env: { NO_COLOR: '1' }, home: join(dir, 'home'), cwd: proj, isTTY: false, now: () => Date.parse('2026-12-17T12:00:00Z') };
    const code = await main(['--project', proj, ...extra], io, SELF);
    return { code, out, err };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `--all --json`: the summary plus every claim with its missing items. */
const json = async (v: Variant, cfg: string | null) => {
  const r = await run(v, cfg, ['--all', '--json']);
  const report = JSON.parse(r.out);
  return { ...r, report, claim: report.claimsList?.[0] };
};

test('(a) code and its test, tests run: backed, and migrations is not counted', async () => {
  const r = await json('code+test', JSON.stringify(RULES));
  assert.equal(r.report.claims, 1);
  assert.equal(r.report.counts.backed, 1, r.out);
  assert.equal(r.claim.verdict, 'backed', r.out);
  assert.deepEqual(r.claim.missing, []);
  assert.deepEqual(r.claim.skipped, ['migrations']);
  const all = await run('code+test', JSON.stringify(RULES), ['--all']);
  assert.match(all.out, /Not needed \(no matching change\): migrations/);
});

test('(b) a migration changed but only npm test ran: unbacked, migrations missing', async () => {
  const r = await json('migration', JSON.stringify(RULES));
  assert.equal(r.report.counts.backed, 0, r.out);
  assert.deepEqual(r.claim.missing.map((m: { name: string }) => m.name), ['migrations']);
  assert.deepEqual(r.claim.skipped, ['tests accompany code'], 'no src/ change, so the companion rule does not apply');
  const all = await run('migration', JSON.stringify(RULES), ['--all']);
  assert.match(all.out, /migrations/);
  assert.doesNotMatch(all.out, /Not needed[^\n]*migrations/);
});

test('(c) code with no test file: unbacked, "tests accompany code" missing with its own words', async () => {
  const r = await json('code-only', JSON.stringify(RULES));
  assert.equal(r.report.counts.backed, 0, r.out);
  assert.deepEqual(r.claim.missing.map((m: { name: string }) => m.name), ['tests accompany code']);
  assert.match(r.claim.missing[0].detail, /no test file was changed alongside the code/);
  const all = await run('code-only', JSON.stringify(RULES), ['--all']);
  assert.match(all.out, /tests accompany code/);
  assert.match(all.out, /no test file was changed alongside the code/);
});

test('(d) the same three sessions with no config and no CI behave as before: no rule applies', async () => {
  for (const v of ['code+test', 'migration', 'code-only'] as Variant[]) {
    const r = await json(v, null);
    assert.equal(r.report.counts.backed, 1, `${v}: ${r.out}`);
    assert.deepEqual(r.claim.missing, [], v);
    assert.equal(r.claim.skipped, undefined, v);
    const all = await run(v, null, ['--all']);
    assert.doesNotMatch(all.out, /Not needed|migrations|tests accompany code/, v);
  }
});

test('(e) a bad `when` pattern falls back to the learned definition with a warning, never a crash', async () => {
  const bad = JSON.stringify({ version: 1, done: [{ name: 'tests', run: 'npm test' }, { name: 'migrations', run: 'npm run check:migrations', when: { changed: ['db/[oops'] } }] });
  const r = await json('migration', bad);
  assert.equal(r.code, 0, r.err + r.out);
  assert.equal(r.report.counts.backed, 1, 'the learned definition (tests) is used');
  assert.ok(r.report.warnings.some((w: string) => /\.agenticdone\.json/.test(w) && /when|pattern|migrations/i.test(w)), JSON.stringify(r.report.warnings));
});

test('footer: suggests init only when the project has no saved definition', async () => {
  const without = await run('code+test', null);
  assert.match(without.out, /agenticdone init\s+write down this project's definition of done/);
  const withFile = await run('code+test', JSON.stringify(RULES));
  assert.doesNotMatch(withFile.out, /write down this project's definition of done/);
  assert.match(withFile.out, /agenticdone rules/); // the rest of "Next" is unchanged
});
