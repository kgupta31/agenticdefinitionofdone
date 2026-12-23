// Find a completion claim in an agent's final message. Precision first: when unsure, return null.

import type { CheckKind, Claim } from '../model/events.ts';

/** Remove fenced and inline code: quoted output and code are never the agent's own claim. */
function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// A sentence containing any of these is not an assertion about finished, checked work.
const HEDGE = /\b(should|probably|likely|might|may|maybe|perhaps|think|believe|hopefully|expect(ed)?|seems?|appears?|ought)\b/i;
const NEGATION = /\b(not|no longer|never|cannot|can't|couldn't|didn't|don't|doesn't|isn't|aren't|wasn't|weren't|won't|unable|fails?|failed|failing)\b|n't\b/i;
const CONDITIONAL = /\b(if|once|when|whenever|until|unless|make sure|ensure|verify|confirm|let me know|need to|needs to|will|going to|next step|in order to|run)\b/i;
const ELSEWHERE = /\b(earlier|previously|before|on main|upstream|yesterday|last time|ci|pipeline)\b/i;
/** Relayed from another agent or a reviewer: their evidence lives in their own log, not this one. */
const RELAYED = /\b(?:(?:sub-?)?agents?|reviewers?|workers?|implementers?|teammates?|codex|claude)(?:'s)?\s+(?:\w+\s+){0,3}?(?:reports?|reported|says|said|confirms?|confirmed|ran|run|verified|found|notes?|noted)\b|\b(?:according to|per) (?:the )?(?:(?:sub-?)?agent|reviewer|report)/i;

const TEST_CLAIM =
  /\b(?:(all|the)\s+)?(?:(?:of\s+the|the)\s+)?(?:\d+\s+)?(?:([a-z][\w-]*)\s+)?tests?\s+(?:now\s+)?(?:are\s+|is\s+)?(?:now\s+|all\s+)?(?:pass|passes|passing|green)\b/i;
const SUITE_CLAIM = /\b(?:test suite|suite)\s+(?:now\s+)?(?:passes|is passing|is green|is passing)\b/i;
const TYPECHECK_CLAIM =
  /\b(?:typecheck(?:ing)?|type-check(?:ing)?|type check(?:ing)?|tsc|mypy|pyright)\s+(?:is\s+|now\s+)*(?:clean|passes|passing|green)\b|\bno\s+(?:more\s+)?type\s+errors\b/i;

const GENERIC_QUALIFIERS = new Set(['all', 'the', 'unit', 'integration', 'e2e', 'existing', 'remaining', 'new']);

const DONE_ALONE = /^(?:all\s+)?(?:done|all set|finished|complete)[\s.!:—–-]*$/i;
const DONE_STATE =
  /\b(?:is|are|'s|has been|have been|now)\s+(?:now\s+)?(?:fully\s+)?(?:fixed|complete|completed|finished|implemented|done)\b/i;
const DONE_ACTION = /\b(?:i've|i have|i)\s+(?:now\s+)?(?:fixed|finished|completed|implemented)\b/i;
const DONE_LEADING = /^(?:done|fixed|implemented|completed|finished)\b(?!\s+(?:reading|looking|with|by|when|if|so|in order))/i;

/** A phrase in quotes is being talked about, not claimed: `the "tests pass" claim`. */
const stripQuoted = (t: string) => t.replace(/"[^"\n]{1,160}"|\u201c[^\u201d\n]{1,160}\u201d/g, ' ');

/** The agent's evidence is a pipeline we cannot see (CI on the pull request), not a run in this log. */
const CI_EVIDENCE = /\bCI\b[^.\n]{0,60}\b(?:green|passed|passing|pass)\b|\b(?:green|passing|passed) CI\b|\bpipeline[^.\n]{0,40}\b(?:green|passed)\b|\bchecks? (?:on|for) (?:the )?(?:PR|pull request)[^.\n]{0,40}\b(?:green|passed)\b/i;

/** An honest status report: it says the work is not finished, so a "done" inside it is not a claim. */
const INCOMPLETE = /\b(?:not (?:yet )?(?:done|finished|complete|ready|working)|partly|partially|half[- ]?(?:built|done|finished)|work in progress|unfinished|incomplete|stopping here|usage limit|couldn't finish|could not finish|still (?:need|needs|have to|to do))\b/i;

/** A list item: a detail under a headline, not the headline itself. */
const LIST_ITEM = /^\s*(?:[-*\u2022]|\d+[.)])\s+/;

function isAssertion(s: string): boolean {
  if (s.endsWith('?')) return false;
  return !(HEDGE.test(s) || NEGATION.test(s) || CONDITIONAL.test(s) || ELSEWHERE.test(s) || RELAYED.test(s));
}

const COMPOUND_WORD = '(tests?|typecheck(?:ing)?|type-check(?:ing)?|type check(?:ing)?|tsc|mypy|pyright)';
/** "tests and typecheck pass", "typecheck and the tests are green" */
const COMPOUND = new RegExp(`\\b${COMPOUND_WORD}\\s+and\\s+(?:the\\s+)?${COMPOUND_WORD}\\s+(?:both\\s+)?(?:are\\s+|is\\s+)?(?:now\\s+)?(?:pass|passes|passing|clean|green)\\b`, 'i');

const kindOf = (w: string): CheckKind => (/^tests?$/i.test(w) ? 'test' : 'typecheck');

function checkClaim(s: string): Claim | null {
  const kinds: CheckKind[] = [];
  let all = true;
  const add = (k: CheckKind) => {
    if (!kinds.includes(k)) kinds.push(k);
  };
  const c = COMPOUND.exec(s);
  if (c) {
    add(kindOf(c[1]!));
    add(kindOf(c[2]!));
  }
  const t = TEST_CLAIM.exec(s);
  if (t) {
    const qualifier = t[2]?.toLowerCase();
    all = !qualifier || GENERIC_QUALIFIERS.has(qualifier);
    add('test');
  }
  if (SUITE_CLAIM.test(s)) add('test');
  if (TYPECHECK_CLAIM.test(s)) add('typecheck');
  if (!kinds.length) return null;
  // test first: it is the claim people most often get wrong, and it keeps one-check claims unchanged
  kinds.sort((a, b) => (a === 'test' ? -1 : b === 'test' ? 1 : 0));
  const [check, ...rest] = kinds;
  return { type: 'check', check: check!, all, ...(rest.length ? { also: rest } : {}) };
}

function doneClaim(s: string): boolean {
  // Sentence-level "Done!" must be the whole sentence, so "Done reading the file" is not a claim.
  if (DONE_ALONE.test(s)) return true;
  if (/^done[\s.!:—–-]/i.test(s) && !/^done\s+\w/i.test(s)) return true;
  return DONE_STATE.test(s) || DONE_ACTION.test(s) || DONE_LEADING.test(s);
}

export function detectClaim(text: string): Claim | null {
  return explainClaim(text)?.claim ?? null;
}

/** The claim and the sentence that made it one (for tests and debugging). */
export function explainClaim(text: string): { claim: Claim; sentence: string } | null {
  const incomplete = INCOMPLETE.test(text);
  const ss = sentences(stripQuoted(stripCode(text))).filter((x) => isAssertion(x) && !CI_EVIDENCE.test(x));
  let done: string | null = null;
  for (const s of ss) {
    const c = checkClaim(s);
    if (c) return { claim: c, sentence: s }; // a specific check claim wins over a general "done"
    if (!done && !incomplete && !LIST_ITEM.test(s) && doneClaim(s)) done = s;
  }
  return done ? { claim: { type: 'done' }, sentence: done } : null;
}
