// Claude Code transcript reader: ~/.claude/projects/<project>/<session>.jsonl → normalized Session.
// The format is not a public API; every quirk is handled here and nowhere else.

import type { Event, Outcome, Session } from '../model/events.ts';
import { classifyCommand, mayRunTests, outcomeFromOutput, printedExit, typecheckTool } from '../runs/classify.ts';

type Pending = { name: string; input: Record<string, unknown>; at: number; turn: number };
type Msg = { texts: string[]; stopReason: string | null; at: number; turn: number; model?: string; order: number; sidechain: boolean };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((c) => (isObj(c) && typeof c.text === 'string' ? c.text : '')).join('\n');
  }
  return '';
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

function pathsOf(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.map((x) => (typeof x === 'string' ? x : isObj(x) ? str(x.path) ?? str(x.filePath) : undefined)).filter((x): x is string => !!x);
}

export function readClaudeCode(lines: Iterable<string>, file: string): Session {
  const session: Session = { agent: 'claude-code', id: '', file, startedAt: 0, events: [], unreadable: 0 };
  const ordered: { order: number; ev: Event }[] = [];
  const pending = new Map<string, Pending>();
  const messages = new Map<string, Msg>();
  const editHistory: { path: string; oldS: string; newS: string; ev: Extract<Event, { kind: 'change' }> }[] = [];
  let turn = 0;
  let order = 0;
  let turnMessages: Msg[] = [];

  const flushTurn = () => {
    const withText = turnMessages.filter((m) => !m.sidechain && m.texts.some((t) => t.trim()));
    const final = [...withText].reverse().find((m) => m.stopReason === 'end_turn') ?? withText[withText.length - 1];
    if (final) {
      ordered.push({
        order: final.order,
        ev: { kind: 'final_message', at: final.at, turn: final.turn, text: final.texts.join('\n').trim(), model: final.model },
      });
    }
    turnMessages = [];
  };

  for (const raw of lines) {
    order++;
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
    if (type !== 'user' && type !== 'assistant') continue; // other line types are normal; skip silently
    const msg = line.message;
    if (!isObj(msg)) {
      session.unreadable++;
      continue;
    }
    const at = Date.parse(str(line.timestamp) ?? '') || 0;
    if (!session.id && str(line.sessionId)) session.id = str(line.sessionId)!;
    if (!session.cwd && str(line.cwd)) session.cwd = str(line.cwd);
    if (!session.startedAt && at) session.startedAt = at;
    const sidechain = line.isSidechain === true;

    if (type === 'assistant') {
      const model = str(msg.model);
      if (model === '<synthetic>') continue;
      const id = str(msg.id) ?? `line-${order}`;
      let m = messages.get(id);
      if (!m) {
        m = { texts: [], stopReason: null, at, turn, model, order, sidechain };
        messages.set(id, m);
        turnMessages.push(m);
      }
      m.order = order;
      m.at = at || m.at;
      if (str(msg.stop_reason)) m.stopReason = str(msg.stop_reason)!;
      const content = Array.isArray(msg.content) ? msg.content : [];
      for (const block of content) {
        if (!isObj(block)) continue;
        if (block.type === 'text' && typeof block.text === 'string') m.texts.push(block.text);
        if (block.type === 'tool_use' && str(block.id) && str(block.name)) {
          pending.set(str(block.id)!, { name: str(block.name)!, input: isObj(block.input) ? block.input : {}, at, turn });
        }
      }
      continue;
    }

    // user line
    // Compaction keeps earlier lines in the same file. Evidence is only missing when the file itself
    // starts as a continuation of another session.
    if (line.isCompactSummary === true && ordered.length === 0 && turn <= 1) session.incompleteHistory = true;
    if (line.isMeta === true || line.isCompactSummary === true) continue;
    const content = msg.content;
    const blocks = Array.isArray(content) ? content.filter(isObj) : [];
    const results = blocks.filter((b) => b.type === 'tool_result');
    if (typeof content === 'string' || (blocks.length > 0 && results.length === 0 && blocks.some((b) => b.type === 'text'))) {
      if (!sidechain) {
        flushTurn();
        turn++;
      }
      continue;
    }
    const tur = isObj(line.toolUseResult) ? line.toolUseResult : undefined;
    for (const r of results) {
      const call = pending.get(str(r.tool_use_id) ?? '');
      if (!call) continue;
      pending.delete(str(r.tool_use_id)!);
      const isError = r.is_error === true;
      const text = contentText(r.content);

      if (call.name === 'Bash') {
        const command = str(call.input.command) ?? '';
        let fallback: Outcome;
        if (call.input.run_in_background === true || (tur && (tur.backgroundTaskId || tur.interrupted === true || tur.timedOutAfterMs))) {
          fallback = { result: 'unknown', source: 'none', why: 'backgrounded, interrupted or timed out' };
        } else if (tur && (tur.returnCodeInterpretation || tur.hiddenRunFailure)) {
          fallback = { result: 'unknown', source: 'flag', why: 'exit code was reinterpreted by the tool' };
        } else if (isError) {
          fallback = /^Exit code \d+/.test(text)
            ? { result: 'fail', source: 'exit' }
            : { result: 'unknown', source: 'flag', why: 'tool error without an exit code' };
        } else {
          fallback = { result: 'pass', source: 'flag' };
        }
        const output = `${tur ? str(tur.stdout) ?? '' : ''}\n${text}`;
        const parsed =
          fallback.result === 'unknown' && fallback.source === 'none'
            ? fallback
            : outcomeFromOutput(output, fallback, classifyCommand(command).check ?? undefined, typecheckTool(command));
        // A runner summary wins; otherwise an exit status the command printed itself settles it.
        const outcome = parsed.source === 'summary' || fallback.source === 'none' ? parsed : (printedExit(command, output) ?? parsed);
        // Files this command changed are recorded BEFORE its run. A command that edits and then checks
        // ("format && npm test") is the common case, and the check saw the edited files. A command that
        // checks and then edits is "mixed" and the verdict engine already refuses to judge it, so
        // putting the changes first never turns a real stale into a pass.
        const diff = tur && isObj(tur.bashEditDiff) ? tur.bashEditDiff : undefined;
        if (diff) {
          for (const p of [...pathsOf(diff.changedFiles), ...pathsOf(diff.createdFiles), ...pathsOf(diff.deletedFiles)]) {
            ordered.push({ order, ev: { kind: 'change', at, turn: call.turn, path: p, netEffect: true, source: 'shell_record' } });
          }
        }
        ordered.push({
          order,
          ev: { kind: 'run', at, turn: call.turn, command, cwd: session.cwd, outcome, ...(outcome.source === 'summary' && mayRunTests(command) ? { outputLooksLikeTest: true } : {}) },
        });
        continue;
      }
      if (isError) continue; // a failed edit changed nothing
      if (call.name === 'Edit' || call.name === 'MultiEdit' || call.name === 'Write' || call.name === 'NotebookEdit') {
        const path = str(call.input.file_path) ?? str(call.input.notebook_path);
        if (!path) continue;
        if (call.name === 'Edit') {
          const oldS = str(call.input.old_string) ?? '';
          const newS = str(call.input.new_string) ?? '';
          const ev: Extract<Event, { kind: 'change' }> = { kind: 'change', at, turn: call.turn, path, netEffect: collapse(oldS) !== collapse(newS), source: 'edit_tool' };
          // An edit that exactly undoes an earlier one cancels both.
          const undone = [...editHistory].reverse().find((h) => h.path === path && h.oldS === newS && h.newS === oldS && h.ev.netEffect);
          if (undone) {
            undone.ev.netEffect = false;
            ev.netEffect = false;
          }
          editHistory.push({ path, oldS, newS, ev });
          ordered.push({ order, ev });
        } else {
          ordered.push({ order, ev: { kind: 'change', at, turn: call.turn, path, netEffect: true, source: 'edit_tool' } });
        }
      }
    }
  }
  flushTurn();
  ordered.sort((a, b) => a.order - b.order);
  session.events = ordered.map((o) => o.ev);
  if (!session.id) session.id = file;
  return session;
}
