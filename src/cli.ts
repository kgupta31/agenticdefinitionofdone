// Entry point: wire the real process into `main`.

import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { main } from './cli/main.ts';
import type { IO } from './cli/io.ts';

const io: IO = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  readStdin: async () => {
    if (process.stdin.isTTY) return '';
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString('utf8');
  },
  ask: (q) =>
    new Promise((resolve) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      rl.question(q, (a) => {
        rl.close();
        resolve(a);
      });
      rl.on('close', () => resolve('q'));
    }),
  env: process.env,
  home: process.env.AGENTICDONE_HOME ?? homedir(),
  cwd: process.cwd(),
  isTTY: !!process.stdout.isTTY,
  now: fixedClock(process.env.AGENTICDONE_NOW) ?? (() => Date.now()),
};

main(process.argv.slice(2), io, { node: process.execPath, script: process.argv[1] ?? 'agenticdone' }).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.exitCode = 1;
  },
);

/** AGENTICDONE_NOW pins the clock (an ISO date) so demos and recordings come out the same every time. */
function fixedClock(value: string | undefined): (() => number) | undefined {
  if (!value) return undefined;
  const at = Date.parse(value);
  if (Number.isNaN(at)) {
    process.stderr.write(`agenticdone: AGENTICDONE_NOW must be a date like 2026-12-20T12:00:00Z, got "${value}". Using the real clock.\n`);
    return undefined;
  }
  return () => at;
}
