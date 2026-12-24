import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli/main.ts';
import type { IO } from '../src/cli/io.ts';

const SELF = { node: 'node', script: '/opt/agenticdone.mjs' };

function fakeIO(cwd: string, env: Record<string, string | undefined> = {}) {
  let out = '';
  let err = '';
  const io: IO = { stdout: (s) => void (out += s), stderr: (s) => void (err += s), readStdin: async () => '', ask: async () => '', env, home: cwd, cwd, isTTY: false, now: () => Date.parse('2026-12-20T12:00:00Z') };
  return { io, out: () => out, err: () => err };
}

/** A small made-up project: two scripts run by CI, a migrations folder, source and a test file. */
function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'agenticdone-initflow-'));
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ scripts: { test: 'vitest run', 'check:migrations': 'node scripts/check.js', lint: 'eslint .' } }),
    '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: npm test\n      - run: npm run check:migrations\n',
    'tsconfig.json': '{}',
    'db/001.sql': 'select 1;\n',
    'src/a.ts': 'export const a = 1;\n',
    'src/a.test.ts': 'export {};\n',
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

async function withProject(fn: (root: string) => Promise<void>) {
  const root = makeProject();
  try {
    await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const run = (root: string, ...argv: string[]) => {
  const t = fakeIO(root);
  return main(argv, t.io, SELF).then((code) => ({ code, out: t.out(), err: t.err() }));
};
const file = (root: string) => join(root, '.agenticdone.json');
const read = (root: string) => JSON.parse(readFileSync(file(root), 'utf8'));

test('init shows each proposal with its reason and the gaps, and writes nothing', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--dir', root);
    assert.equal(r.code, 0);
    assert.match(r.out, /Always required/);
    assert.match(r.out, /your CI runs this/);
    assert.match(r.out, /Suggested/);
    assert.match(r.out, /Gaps I noticed/);
    assert.match(r.out, /no typecheck script/);
    assert.match(r.out, /agenticdone init --write/);
    assert.match(r.out, /agenticdone init --add/);
    assert.doesNotMatch(r.out, /\u001b\[/, 'plain words, no colour codes');
    assert.equal(existsSync(file(root)), false);
  });
});

test('init --write saves scan items with source and keeps suggested rules off', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--dir', root, '--write');
    assert.equal(r.code, 0);
    const done = read(root).done as Array<Record<string, unknown>>;
    assert.ok(done.length >= 3);
    for (const i of done) assert.equal(i.source, 'scan', `${i.name} carries source`);
    const rule = done.find((i) => i.name === 'tests accompany code');
    assert.equal(rule?.off, true);
    assert.equal(rule?.also, 'test-file-changed');
    assert.equal(done.find((i) => i.name === 'tests')?.off, undefined, 'a check CI runs is required');
    assert.ok(!readdirSync(root).some((f) => f.endsWith('.tmp')), 'no temp file left behind');
  });
});

test('init --write refuses to overwrite, as before', async () => {
  await withProject(async (root) => {
    await run(root, 'init', '--dir', root, '--write');
    const before = readFileSync(file(root), 'utf8');
    const again = await run(root, 'init', '--dir', root, '--write');
    assert.equal(again.code, 1);
    assert.match(again.out, /already exists, so I left it alone/);
    assert.equal(readFileSync(file(root), 'utf8'), before);
  });
});

test('init --refresh updates scan items and leaves the user\'s items alone', async () => {
  await withProject(async (root) => {
    const mine = { name: 'mine', run: 'npm run smoke', when: { changed: ['src/**'] } };
    const stale = { name: 'tests', run: 'make old', source: 'scan' };
    const text = JSON.stringify({ _examples: ['keep me'], done: [mine, stale] }, null, 2) + '\n';
    writeFileSync(file(root), text);
    const r = await run(root, 'init', '--dir', root, '--refresh');
    assert.equal(r.code, 0);
    const saved = read(root);
    assert.deepEqual(saved._examples, ['keep me']);
    assert.deepEqual(saved.done[0], mine);
    assert.equal(saved.done.find((i: { name: string }) => i.name === 'tests').run, 'npm test');
    assert.match(r.out, /not touched/);
  });
});

test('init --refresh with no file explains what to do instead', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--dir', root, '--refresh');
    assert.equal(r.code, 2);
    assert.match(r.err, /init --write/);
    assert.equal(existsSync(file(root)), false);
  });
});

test('init --add adds a check and refuses a duplicate', async () => {
  await withProject(async (root) => {
    writeFileSync(file(root), JSON.stringify({ done: [{ name: 'tests', run: 'npm test' }] }));
    const ok = await run(root, 'init', '--dir', root, '--add', 'checkout smoke', 'npm run smoke:checkout', '--when', 'src/checkout/**');
    assert.equal(ok.code, 0);
    assert.deepEqual(read(root).done.at(-1), { name: 'checkout smoke', run: 'npm run smoke:checkout', when: { changed: ['src/checkout/**'] } });
    assert.match(ok.out, /Added "checkout smoke"/);
    const dup = await run(root, 'init', '--dir', root, '--add', 'Checkout Smoke', 'npm run other');
    assert.equal(dup.code, 2);
    assert.match(dup.err, /already a check called/);
    assert.equal(read(root).done.length, 2);
  });
});

test('init --add parses with init first or after --dir, and a missing name or command gives the usage message', async () => {
  await withProject(async (root) => {
    const a = await run(root, 'init', '--add', 'one', 'npm run one', '--when', 'src/**');
    assert.equal(a.code, 0);
    const b = await run(root, 'init', '--dir', root, '--add', 'two', 'npm run two');
    assert.equal(b.code, 0);
    const names = read(root).done.map((i: { name: string }) => i.name);
    assert.ok(names.includes('one') && names.includes('two'));
    for (const argv of [['init', '--add'], ['init', '--add', 'only a name']]) {
      const r = await run(root, ...argv);
      assert.equal(r.code, 2);
      assert.match(r.err, /--add needs a name and a command, for example: agenticdone init --add "checkout smoke" "npm run smoke:checkout"/);
    }
  });
});

test('init --add never runs the command', async () => {
  await withProject(async (root) => {
    const marker = join(root, 'ran.txt');
    const r = await run(root, 'init', '--dir', root, '--add', 'touchy', `node -e "require('fs').writeFileSync('${marker}','x')"`);
    assert.equal(r.code, 0);
    assert.equal(existsSync(marker), false);
  });
});

test('init --add with no file starts from the scan, so the learned checks are not lost', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--dir', root, '--add', 'checkout smoke', 'npm run smoke:checkout');
    assert.equal(r.code, 0);
    const done = read(root).done as Array<{ name: string; source?: string }>;
    assert.ok(done.some((i) => i.name === 'tests' && i.source === 'scan'));
    assert.equal(done.at(-1)?.name, 'checkout smoke');
    assert.match(r.out, /Started from what I learned/);
  });
});

test('init --add --when with a bad pattern exits 2 with the pattern in the message and writes nothing', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--dir', root, '--add', 'x', 'npm run x', '--when', 'src/{a,b}');
    assert.equal(r.code, 2);
    assert.match(r.err, /src\/\{a,b\}/);
    assert.equal(existsSync(file(root)), false);
  });
});

test('init --add refuses a multi-line command and an unreadable existing file', async () => {
  await withProject(async (root) => {
    const multi = await run(root, 'init', '--dir', root, '--add', 'x', 'npm test\nrm y');
    assert.equal(multi.code, 2);
    assert.match(multi.err, /one line/);
    writeFileSync(file(root), '{ not json');
    const bad = await run(root, 'init', '--dir', root, '--add', 'x', 'npm run x');
    assert.equal(bad.code, 2);
    assert.match(bad.err, /not valid JSON/);
    assert.equal(readFileSync(file(root), 'utf8'), '{ not json');
  });
});

test('--when without --add is a plain usage error', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--dir', root, '--when', 'src/**');
    assert.equal(r.code, 2);
    assert.match(r.err, /--when only works together with --add/);
  });
});

test('--add with unquoted words is refused, not saved as the command "npm"', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--add', 'smoke', 'npm', 'run', 'smoke');
    assert.equal(r.code, 2);
    assert.match(r.err, /put the command in quotes/);
    assert.match(r.err, /agenticdone init --add "smoke" "npm run smoke"/);
    assert.equal(existsSync(file(root)), false);
  });
});

test('a malformed item in an existing file is a plain refusal, exit 2, file unchanged', async () => {
  for (const text of ['{"done":[1,null]}', '{"done":[{"run":"npm test"}]}', '{"done":"npm test"}', '{"done":{"name":"x"}}']) {
    for (const argv of [['init', '--add', 'x', 'make ok'], ['init', '--refresh']]) {
      await withProject(async (root) => {
        writeFileSync(file(root), text);
        const r = await run(root, ...argv);
        assert.equal(r.code, 2, `${text} ${argv[1]}`);
        assert.match(r.err, /did not change|needs a "done" list/);
        assert.doesNotMatch(r.err, /TypeError/);
        assert.equal(readFileSync(file(root), 'utf8'), text);
      });
    }
  }
});

test('the default view of a project that already has a file does not offer --write', async () => {
  await withProject(async (root) => {
    writeFileSync(file(root), JSON.stringify({ done: [{ name: 'mine', run: 'make ok' }] }));
    const r = await run(root, 'init');
    assert.match(r.out, /You already have \.agenticdone\.json/);
    assert.doesNotMatch(r.out, /Nothing is saved yet/);
    assert.doesNotMatch(r.out, /init --write/);
    assert.match(r.out, /init --refresh/);
    assert.match(r.out, /init --add/);
  });
});

test('counts are pluralised correctly', async () => {
  await withProject(async (root) => {
    writeFileSync(file(root), JSON.stringify({ done: [] }));
    const one = await run(root, 'init', '--add', 'a', 'make a');
    assert.match(one.out, /1 check now\./);
    const two = await run(root, 'init', '--add', 'b', 'make b');
    assert.match(two.out, /2 checks now\./);
    const same = await run(root, 'init', '--refresh');
    assert.match(same.out, /Your own 2 items were not touched\./);
  });
  await withProject(async (root) => {
    const r0 = await run(root, 'init', '--write');
    assert.match(r0.out, /Wrote \.agenticdone\.json with \d+ items?\./);
    const r = await run(root, 'init', '--refresh');
    assert.doesNotMatch(r.out, /0 items/);
    assert.doesNotMatch(r.out, /Your own/);
  });
});

test('--when given twice is refused with a plain message', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--add', 'x', 'make ok', '--when', 'src/**', '--when', 'db/**');
    assert.equal(r.code, 2);
    assert.match(r.err, /Give --when once/);
    assert.equal(existsSync(file(root)), false);
  });
});

test('no sessions: exit 3 keeps its message, points to init, and the first-run offer still appears', async () => {
  await withProject(async (root) => {
    const home = mkdtempSync(join(tmpdir(), 'agenticdone-emptyhome-'));
    try {
      let out = '';
      let err = '';
      let asked = 0;
      const io: IO = { stdout: (s) => void (out += s), stderr: (s) => void (err += s), readStdin: async () => '', ask: async () => (asked++, 's'), env: {}, home, cwd: root, isTTY: true, now: () => Date.parse('2026-12-20T12:00:00Z') };
      const code = await main([], io, SELF);
      assert.equal(code, 3);
      assert.match(err, /no agent sessions found/);
      assert.match(err, /Or set up your definition of done now:  agenticdone init/);
      assert.match(out, /No definition of done saved for this project yet/);
      assert.equal(asked, 1);
      assert.equal(existsSync(file(root)), true);
      // and never for --json
      rmSync(file(root));
      out = '';
      assert.equal(await main(['--json'], io, SELF), 3);
      assert.equal(out, '');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

test('init --add on a file over 1 MB is a plain refusal and leaves it alone', async () => {
  await withProject(async (root) => {
    const text = JSON.stringify({ done: [{ name: 'a', run: 'make a' }], pad: 'x'.repeat(1_100_000) });
    writeFileSync(file(root), text);
    for (const argv of [['init', '--add', 'b', 'make b'], ['init', '--refresh']]) {
      const r = await run(root, ...argv);
      assert.equal(r.code, 2);
      assert.match(r.err, /too big to be a definition of done/);
    }
    assert.equal(readFileSync(file(root), 'utf8'), text);
  });
});

test('"Started from what I learned" is only said when the scan contributed items', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--add', 'smoke', 'make smoke');
    assert.match(r.out, /Started from what I learned/);
  });
  const bare = mkdtempSync(join(tmpdir(), 'agenticdone-bare-'));
  try {
    const r = await run(bare, 'init', '--add', 'smoke', 'make smoke');
    assert.equal(r.code, 0);
    assert.doesNotMatch(r.out, /Started from what I learned/);
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});

test('an escape byte in a name is refused through the CLI', async () => {
  await withProject(async (root) => {
    const r = await run(root, 'init', '--add', 'bad\u001b[2Jname', 'make ok');
    assert.equal(r.code, 2);
    assert.match(r.err, /control characters/);
    assert.equal(existsSync(file(root)), false);
  });
});
