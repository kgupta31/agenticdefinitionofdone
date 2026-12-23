// Find agent transcripts on this machine, read them, and attach sub-agent work to its parent session.

import { readdirSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import type { Agent, Event, Session } from '../model/events.ts';
import { readClaudeCode } from '../readers/claude-code.ts';
import { readCodex } from '../readers/codex.ts';

export type FoundFile = { agent: Agent; file: string; parentFile?: string; mtime: number };

export type DiscoverOptions = {
  home: string;
  /** Only files modified in the last N days. */
  days: number;
  agent?: Agent;
  /** Read this directory instead of the agents' default locations. */
  path?: string;
  now?: number;
};

export function defaultLocations(home: string): { agent: Agent; dir: string }[] {
  return [
    { agent: 'claude-code', dir: join(home, '.claude', 'projects') },
    { agent: 'codex', dir: join(home, '.codex', 'sessions') },
  ];
}

function walk(dir: string, out: string[], depth = 0): void {
  if (depth > 8) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out, depth + 1);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
}

/** Codex lines carry a `payload`; Claude Code lines do not. */
export function sniffAgent(file: string): Agent | null {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(4096);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const first = buf.subarray(0, n).toString('utf8').split('\n').find((l) => l.trim());
    if (!first) return null;
    const obj = JSON.parse(first);
    return obj && typeof obj === 'object' && 'payload' in obj ? 'codex' : 'claude-code';
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Claude Code keeps sub-agent transcripts at <session>/subagents/*.jsonl, next to <session>.jsonl. */
function parentOf(file: string): string | undefined {
  if (basename(dirname(file)) !== 'subagents') return undefined;
  const sessionDir = dirname(dirname(file));
  return `${sessionDir}.jsonl`;
}

export function discoverFiles(opts: DiscoverOptions): { files: FoundFile[]; searched: string[] } {
  const now = opts.now ?? Date.now();
  const cutoff = now - opts.days * 86_400_000;
  const roots = opts.path ? [{ agent: null as Agent | null, dir: opts.path }] : defaultLocations(opts.home);
  const files: FoundFile[] = [];
  for (const root of roots) {
    if (opts.agent && root.agent && root.agent !== opts.agent) continue;
    const found: string[] = [];
    // --path may name one log file: read it whatever its age, since it was asked for by name.
    const single = isFile(root.dir);
    if (single) found.push(root.dir);
    else walk(root.dir, found);
    for (const file of found) {
      let mtime: number;
      try {
        mtime = statSync(file).mtimeMs;
      } catch {
        continue;
      }
      if (mtime < cutoff && !single) continue;
      const agent = root.agent ?? sniffAgent(file);
      if (!agent || (opts.agent && agent !== opts.agent)) continue;
      const parentFile = agent === 'claude-code' ? parentOf(file) : undefined;
      files.push({ agent, file, mtime, ...(parentFile ? { parentFile } : {}) });
    }
  }
  return { files, searched: roots.map((r) => r.dir) };
}

export function readSession(found: FoundFile): Session {
  const text = readFileSync(found.file, 'utf8');
  const lines = text.split('\n');
  return found.agent === 'codex' ? readCodex(lines, found.file) : readClaudeCode(lines, found.file);
}

/**
 * Put a sub-agent's runs and edits into its parent session, in time order, under the parent turn
 * that was active then. Its own messages are not claims to the user, so they are dropped.
 */
export function mergeSubagent(parent: Session, sub: Session): void {
  for (const ev of sub.events) {
    if (ev.kind === 'final_message') continue;
    let idx = parent.events.findIndex((p) => p.at > ev.at);
    if (idx < 0) idx = parent.events.length;
    const prev = parent.events[idx - 1];
    const moved: Event = { ...ev, turn: prev ? prev.turn : 1 };
    parent.events.splice(idx, 0, moved);
  }
  parent.unreadable += sub.unreadable;
}

/** Read every found file, merging sub-agents into parents. Sub-agents without a parent stand alone. */
export function loadSessions(files: FoundFile[]): { sessions: Session[]; failedFiles: number } {
  const byFile = new Map<string, Session>();
  let failedFiles = 0;
  const read = (f: FoundFile) => {
    try {
      return readSession(f);
    } catch {
      failedFiles++;
      return null;
    }
  };
  for (const f of files.filter((f) => !f.parentFile)) {
    const s = read(f);
    if (s) byFile.set(f.file, s);
  }
  for (const f of files.filter((f) => f.parentFile)) {
    const s = read(f);
    if (!s) continue;
    const parent = byFile.get(f.parentFile!);
    if (parent) mergeSubagent(parent, s);
    else byFile.set(f.file, s);
  }
  return { sessions: [...byFile.values()], failedFiles };
}
