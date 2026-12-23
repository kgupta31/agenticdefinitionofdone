// `agenticdone demo`: the real report on made-up sessions, so you can see what agenticdone does before
// pointing it at your own history. Builds a throwaway home folder, reports on it, deletes it.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeDemoHome } from '../demo/data.ts';
import { runReport } from './report.ts';
import type { ReportFlags } from './report.ts';
import type { IO } from '../cli/io.ts';

export function runDemo(io: IO, flags: Pick<ReportFlags, 'all' | 'json'>): number {
  const dir = mkdtempSync(join(tmpdir(), 'agenticdone-demo-'));
  try {
    const { home } = makeDemoHome(join(dir, 'home'), io.now());
    const text = !flags.json;
    if (text) io.stdout('agenticdone demo · made-up sessions in three practice projects (your own logs are not read)\n\n');
    // Paths in the output point into the throwaway folder; show them as ~ like a real home.
    const demoIO: IO = { ...io, home, stdout: (s) => io.stdout(s.split(home).join('~')) };
    const code = runReport(demoIO, { days: 30, all: flags.all, json: flags.json });
    if (text) io.stdout('\nThat was made-up data. To check your own agents, run:  agenticdone\n');
    return code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
