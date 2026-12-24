// Read one live transcript (the file a running Claude Code or Codex session is writing), with its
// sub-agent work merged in. Shared by the guard hook and the status bar, so both see the same session.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readClaudeCode } from '../readers/claude-code.ts';
import { readCodex } from '../readers/codex.ts';
import { mergeSubagent, sniffAgent } from './discover.ts';
import { isRelevantChange } from '../changes/relevant.ts';
import type { Session } from '../model/events.ts';

export function loadTranscript(path: string, cwdFallback?: string): Session {
  // The same hooks answer Claude Code and (unverified, see docs/guard.md) Codex: read whichever log it was given.
  const codex = sniffAgent(path) === 'codex';
  const lines = readFileSync(path, 'utf8').split('\n');
  const session = codex ? readCodex(lines, path) : readClaudeCode(lines, path);
  if (!session.cwd && cwdFallback) session.cwd = cwdFallback;
  const subDir = join(path.replace(/\.jsonl$/, ''), 'subagents');
  if (!codex && existsSync(subDir)) {
    for (const f of readdirSync(subDir).filter((x) => x.endsWith('.jsonl'))) {
      mergeSubagent(session, readClaudeCode(readFileSync(join(subDir, f), 'utf8').split('\n'), join(subDir, f)));
    }
  }
  return session;
}

const MARKERS = ['.git', 'package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'Gemfile', 'pom.xml', 'build.gradle', 'composer.json', 'Makefile'];

/** The project folder a file belongs to: its nearest parent that looks like a project root. */
export function projectRootOf(file: string, exists: (p: string) => boolean = existsSync): string | undefined {
  let dir = dirname(file);
  for (let i = 0; i < 40; i++) {
    if (MARKERS.some((m) => exists(join(dir, m)))) return dir;
    const up = dirname(dir);
    if (up === dir || up === '/' || up === process.env.HOME) return undefined;
    dir = up;
  }
  return undefined;
}

/**
 * A session is opened in one folder but the agent may be working in another (a sibling repo, a worktree).
 * Judging only the opening folder would make the status bar say "nothing changed" for the whole session.
 * If no change landed inside the opening folder, follow the work: use the project of the latest real edit.
 * Returns the new project folder when it moved, otherwise undefined. Mutates `session.cwd`.
 */
export function followWork(session: Session, exists: (p: string) => boolean = existsSync): string | undefined {
  const edits = session.events.filter((e): e is Extract<Session['events'][number], { kind: 'change' }> => e.kind === 'change' && e.netEffect);
  if (edits.some((e) => isRelevantChange(e.path, session.cwd))) return undefined; // the work is where the session started
  for (const e of [...edits].reverse()) {
    if (!isRelevantChange(e.path, undefined)) continue; // scratch files, agent memory, docs: not the project
    const root = projectRootOf(e.path, exists);
    if (root) {
      session.cwd = root;
      return root;
    }
  }
  return undefined;
}
