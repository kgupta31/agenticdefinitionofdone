// Everything the commands need from the outside world, passed in so tests can fake it.

export type IO = {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  /** Read all of stdin (used by the guard hook). */
  readStdin: () => Promise<string>;
  /** Ask a question and get one line back (used by `agenticdone label`). */
  ask: (question: string) => Promise<string>;
  env: Record<string, string | undefined>;
  home: string;
  cwd: string;
  isTTY: boolean;
  now: () => number;
};

export const EXIT = { ok: 0, usage: 2, noTranscripts: 3, failed: 1 } as const;
