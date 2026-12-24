// Codex transcript reader: ~/.codex/sessions/**/*.jsonl → normalized Session.
// Codex documents its transcript as "not a stable interface"; all format handling lives here.

import type { Event, Outcome, Session } from '../model/events.ts';
import { classifyCommand, mayRunTests, outcomeFromOutput, printedExit, typecheckTool } from '../runs/classify.ts';

type Run = Extract<Event, { kind: 'run' }>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const SHELLS = new Set(['bash', 'sh', 'zsh', '/bin/bash', '/bin/sh', '/bin/zsh']);

function commandFrom(args: Record<string, unknown>): string {
  const c = args.cmd ?? args.command;
  if (typeof c === 'string') return c;
  if (Array.isArray(c) && c.every((x) => typeof x === 'string')) {
    const parts = c as string[];
    if (parts.length >= 3 && SHELLS.has(parts[0]!) && /^-l?c$/.test(parts[1]!)) return parts.slice(2).join(' ');
    return parts.join(' ');
  }
  return '';
}

/** Codex output is either a text block with a "Process exited with code N" header, or older JSON. */
function parseOutput(output: string): { exit: number | null; running: number | null; text: string } {
  try {
    const j = JSON.parse(output);
    if (isObj(j) && isObj(j.metadata) && typeof j.metadata.exit_code === 'number') {
      return { exit: j.metadata.exit_code, running: null, text: str(j.output) ?? '' };
    }
  } catch {
    /* not JSON: the usual case */
  }
  const exit = /Process exited with code (\d+)/.exec(output);
  const running = /Process running with session ID (\d+)/.exec(output);
  return { exit: exit ? Number(exit[1]) : null, running: running ? Number(running[1]) : null, text: output };
}

function outcomeOf(exit: number | null, text: string, command = ''): Outcome {
  const fallback: Outcome =
    exit === null ? { result: 'unknown', source: 'none', why: 'no exit code recorded' } : { result: exit === 0 ? 'pass' : 'fail', source: 'exit' };
  const parsed = outcomeFromOutput(text, fallback, classifyCommand(command).check ?? undefined, typecheckTool(command));
  return parsed.source === 'summary' || exit === null ? parsed : (printedExit(command, text) ?? parsed);
}

export function readCodex(lines: Iterable<string>, file: string): Session {
  const session: Session = { agent: 'codex', id: '', file, startedAt: 0, events: [], unreadable: 0 };
  const calls = new Map<string, { kind: 'exec' | 'stdin'; command?: string; sessionRef?: number; at: number; turn: number }>();
  const running = new Map<number, Run>();
  let turn = 0;
  let model: string | undefined;
  let lastAssistant: { text: string; at: number } | null = null;
  let completed: { text: string; at: number } | null = null;

  const flushTurn = () => {
    const final = completed ?? lastAssistant;
    if (final && final.text.trim()) session.events.push({ kind: 'final_message', at: final.at, turn, text: final.text.trim(), model });
    completed = null;
    lastAssistant = null;
  };

  for (const raw of lines) {
    if (!raw.trim()) continue;
    let line: unknown;
    try {
      line = JSON.parse(raw);
    } catch {
      session.unreadable++;
      continue;
    }
    if (!isObj(line)) {
      session.unreadable++;
      continue;
    }
    const type = line.type;
    if (type === 'compacted' && session.events.length === 0) session.incompleteHistory = true;
    if (!['session_meta', 'turn_context', 'response_item', 'event_msg'].includes(type as string)) continue;
    const p = line.payload;
    if (!isObj(p)) {
      session.unreadable++;
      continue;
    }
    const at = Date.parse(str(line.timestamp) ?? '') || 0;
    if (!session.startedAt && at) session.startedAt = at;

    if (type === 'session_meta') {
      session.id ||= str(p.id) ?? '';
      session.cwd ||= str(p.cwd);
      continue;
    }
    if (type === 'turn_context') {
      model = str(p.model) ?? model;
      session.cwd ||= str(p.cwd);
      continue;
    }
    if (type === 'event_msg') {
      if (p.type === 'user_message') {
        flushTurn();
        turn++;
      } else if (p.type === 'task_complete' && str(p.last_agent_message)) {
        completed = { text: str(p.last_agent_message)!, at };
      } else if (p.type === 'patch_apply_end' && p.success !== false && isObj(p.changes)) {
        for (const path of Object.keys(p.changes)) {
          session.events.push({ kind: 'change', at, turn, path, netEffect: true, source: 'patch' });
        }
      }
      continue; // agent_message duplicates response_item messages; ignored on purpose
    }
    // response_item
    if (p.type === 'function_call') {
      const name = str(p.name);
      const callId = str(p.call_id);
      if (!callId) continue;
      let args: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(str(p.arguments) ?? '{}');
        if (isObj(parsed)) args = parsed;
      } catch {
        session.unreadable++;
        continue;
      }
      if (name === 'exec_command' || name === 'shell' || name === 'local_shell') {
        calls.set(callId, { kind: 'exec', command: commandFrom(args), at, turn });
      } else if (name === 'write_stdin' && typeof args.session_id === 'number') {
        calls.set(callId, { kind: 'stdin', sessionRef: args.session_id, at, turn });
      }
    } else if (p.type === 'function_call_output') {
      const call = calls.get(str(p.call_id) ?? '');
      if (!call) continue;
      calls.delete(str(p.call_id)!);
      const out = parseOutput(typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? ''));
      if (call.kind === 'exec') {
        const run: Run = { kind: 'run', at, turn: call.turn, command: call.command ?? '', cwd: session.cwd, outcome: outcomeOf(out.exit, out.text, call.command ?? '') };
        if (run.outcome.source === 'summary' && mayRunTests(run.command)) run.outputLooksLikeTest = true;
        if (out.exit === null && out.running !== null) {
          run.outcome = { result: 'unknown', source: 'none', why: 'still running when last seen' };
          running.set(out.running, run);
        }
        session.events.push(run);
      } else if (call.sessionRef !== undefined && out.exit !== null) {
        // A long-running command finished: complete the original run in place.
        const run = running.get(call.sessionRef);
        if (run) {
          run.outcome = outcomeOf(out.exit, out.text, run.command);
          if (run.outcome.source === 'summary' && mayRunTests(run.command)) run.outputLooksLikeTest = true;
          running.delete(call.sessionRef);
        }
      }
    } else if (p.type === 'message' && p.role === 'assistant' && Array.isArray(p.content)) {
      const text = p.content.map((c) => (isObj(c) && typeof c.text === 'string' ? c.text : '')).join('\n');
      if (text.trim()) lastAssistant = { text, at };
    }
  }
  flushTurn();
  if (!session.id) session.id = file;
  return session;
}
