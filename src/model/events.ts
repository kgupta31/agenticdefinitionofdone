// Normalized event model. Readers produce these; the verdict engine only ever sees these.

export type CheckKind = 'test' | 'typecheck';

export type Outcome = {
  result: 'pass' | 'fail' | 'unknown';
  /** Where the result came from: a runner summary line, an exit code, an error flag, an exit status the command itself printed, or nothing. */
  source: 'summary' | 'exit' | 'flag' | 'printed' | 'none';
  why?: string;
};

export type Event =
  | { kind: 'final_message'; at: number; turn: number; text: string; model?: string }
  | {
      kind: 'run';
      at: number;
      turn: number;
      command: string;
      cwd?: string;
      outcome: Outcome;
      /** Set when the output itself contained a test runner summary (works for unknown commands). */
      outputLooksLikeTest?: boolean;
    }
  | {
      kind: 'change';
      at: number;
      turn: number;
      path: string;
      netEffect: boolean;
      source: 'edit_tool' | 'patch' | 'shell_record';
    };

export type Agent = 'claude-code' | 'codex';

export type Session = {
  agent: Agent;
  id: string;
  file: string;
  cwd?: string;
  startedAt: number;
  events: Event[];
  /** Lines of a known type whose shape we could not read. Unknown line types are not counted. */
  unreadable: number;
  /** Earlier history was compacted or continued from another session, so evidence may be missing. */
  incompleteHistory?: boolean;
};

export type Claim = { type: 'done' } | { type: 'check'; check: CheckKind; all: boolean; /** other checks named in the same claim: "tests and typecheck pass" */ also?: CheckKind[] };

export type ChecklistItem = {
  name: string;
  run?: string;
  check?: CheckKind;
  /** Only required when the agent changed a file matching one of these globs. */
  when?: { changed: string[] };
  /** A companion change instead of a run: backed when a test file changed too. */
  also?: 'test-file-changed';
  /** Set on items the scan wrote. Re-running the scan may update these and never anything else. */
  source?: 'scan';
};

/** Per-item results, listed from worst to best. */
export const ITEM_RESULTS = ['contradicted', 'unknown', 'no_run', 'stale', 'backed'] as const;
export type ItemResult = (typeof ITEM_RESULTS)[number];

export type ItemJudgement = {
  item: ChecklistItem;
  result: ItemResult;
  lastRun?: { at: number; command: string };
  changedAfter: string[];
  /** Set on an unknown result when the run was a helper script whose inside we cannot see. */
  why?: 'script' | 'companion';
};

export type Judgement = {
  claim: Claim;
  turn: number;
  at: number;
  model?: string;
  text: string;
  verdict: ItemResult | 'not_judged' | 'no_checklist';
  items: ItemJudgement[];
  /** Items that did not apply to this claim because no changed file matched their `when`. */
  skipped?: ChecklistItem[];
};
