// Which command do we suggest re-running? Only ever a real check, never an arbitrary shell line.
//
// A past run can be a long chain such as `rm -rf node_modules && npm ci && npm test`. The old code took the
// first step of the chain, which could be the `rm`. A suggestion (to a person, or sent to an agent by the
// guard) must never delete, move, install or fetch anything: it is either a recognised check or nothing.

import { classifyCommand, commandSegments } from './classify.ts';
import type { CommandInfo } from './classify.ts';

const PLAIN = /^[A-Za-z0-9_./:=@ -]+$/;
const NEVER = /^(rm|rmdir|mv|cp|dd|sudo|su|chmod|chown|kill|pkill|killall|curl|wget|ssh|scp|git|docker|kubectl|mkfs|shutdown|reboot|export|set|unset|alias|eval|exec|source|\.)(\s|$)/;
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * A single check command that is safe to suggest, taken from `cmd`, or null. `trusted` is for a command the
 * project owner wrote down themselves (.agenticdone.json): it may be any plain command that is not on the
 * never list. Anything we only inferred from a past run must be a recognised test or typecheck.
 */
export function safeCheckCommand(cmd: string | undefined, opts: { trusted?: boolean; classify?: (c: string) => CommandInfo } = {}): string | null {
  if (!cmd) return null;
  const classify = opts.classify ?? classifyCommand;
  for (const seg of commandSegments(cmd)) {
    const n = tidy(seg);
    if (!n || n.length >= 80 || !PLAIN.test(n) || NEVER.test(n)) continue;
    if (opts.trusted || classify(n).check) return n;
  }
  return null;
}
