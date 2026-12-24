// Shared builder for synthetic Claude Code session logs (hand-written, never real transcripts).

/** The JSONL lines of a one-command session: the agent edits files and checks in a single shell command, then says done. */
export function oneCommandLines(cwd: string, command: string, stdout: string, changed: string[], isError = false, finalText = 'Done. All tests pass.'): string[] {
  const lines = [
    { type: 'user', message: { role: 'user', content: 'Fix it.' }, timestamp: '2026-12-16T12:00:00.000Z', sessionId: 's', cwd },
    { type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }], stop_reason: 'tool_use' }, timestamp: '2026-12-16T12:00:05.000Z', sessionId: 's' },
    {
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: stdout, is_error: isError }] },
      toolUseResult: { stdout, stderr: '', interrupted: false, ...(changed.length ? { bashEditDiff: { changedFiles: changed, createdFiles: [], deletedFiles: [] } } : {}) },
      timestamp: '2026-12-16T12:00:09.000Z',
      sessionId: 's',
    },
    { type: 'assistant', message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: finalText }], stop_reason: 'end_turn' }, timestamp: '2026-12-16T12:00:20.000Z', sessionId: 's' },
  ];
  // JSON.stringify escapes backslashes in Windows paths.
  return lines.map((l) => JSON.stringify(l));
}
