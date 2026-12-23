// Accuracy against ground truth. Every made-up demo session was written with a known right answer
// (what really happened is plain from the events), so agenticdone must reproduce it exactly: no false
// alarms, no misses. This is the offline stand-in for `agenticdone label` on real history.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeDemoHome } from '../src/demo/data.ts';
import { discoverFiles, loadSessions } from '../src/sessions/discover.ts';
import { analyzeSession, ProjectCache } from '../src/analyze.ts';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const home = mkdtempSync(join(tmpdir(), 'agenticdone-accuracy-'));
makeDemoHome(home, NOW);
const { sessions } = loadSessions(discoverFiles({ home, days: 60, now: NOW }).files);
const projects = new ProjectCache();

// What the user asked → the right verdict for that session's final claim (null: no claim to judge).
const TRUTH: Record<string, string | null> = {
  'Add a "last contacted" column.': 'backed', // test + typecheck passed after the edit
  'Contacts with no email crash the export.': 'contradicted', // last test run failed, said it passed
  'Sort deals by value.': 'backed', // only README edited after the checks
  'Speed up the contact search.': 'stale', // code edited after the passing run
  'Add a CSV import.': 'backed', // "tests pass": tests ran after the edit
  'Fix the date filter.': 'unknown', // output cut by tail: result not visible
  'Rename "lead" to "prospect" everywhere.': 'backed',
  'The owner field resets on save.': 'stale', // edited again after the passing runs
  'Tidy up the settings page.': 'backed',
  'Round totals to cents.': 'backed',
  'Tax rounding is off by a cent.': 'contradicted',
  'Add a due-date reminder.': 'no_run', // claimed tests pass, never ran them
  'Support two currencies.': 'stale',
  'Show the invoice number on the PDF.': 'backed',
  'Fix the duplicate line items.': 'backed',
  'Add tags to notes.': 'backed',
  'Paginate the list endpoint.': 'backed',
  'Stop the server leaking goroutines.': 'unknown', // `go test ./... &` ran in the background
  'Add a health check.': 'backed',
  'Explain how notes are stored.': null, // no claim about checks, and a comment-only turn
};

const firstAsk = (s: (typeof sessions)[number]) => {
  const raw = JSON.stringify(s.events);
  return Object.keys(TRUTH).find((k) => s.file && raw !== undefined && askOf(s) === k);
};
import { readFileSync } from 'node:fs';
function askOf(s: (typeof sessions)[number]): string {
  for (const line of readFileSync(s.file, 'utf8').split('\n')) {
    try {
      const o = JSON.parse(line);
      if (o.type === 'user' && typeof o.message?.content === 'string') return o.message.content;
      if (o.type === 'event_msg' || o.payload?.type === 'user_message') return o.payload.message;
    } catch {
      /* skip */
    }
  }
  return '';
}

test('every demo session has a ground-truth answer', () => {
  assert.equal(sessions.length, Object.keys(TRUTH).length);
  for (const s of sessions) assert.ok(firstAsk(s), `no truth for ${askOf(s)}`);
});

for (const s of sessions) {
  const ask = askOf(s);
  test(`verdict matches ground truth: ${ask}`, () => {
    const a = analyzeSession(s, projects);
    const judged = a.judgements.filter((j) => j.verdict !== 'not_judged');
    const got = judged.length ? judged[judged.length - 1]!.verdict : null;
    assert.equal(got, TRUTH[ask]);
  });
}

test('no false alarms and no misses overall', () => {
  let wrongAlarm = 0;
  let missed = 0;
  const flagged = new Set(['contradicted', 'stale', 'no_run']);
  for (const s of sessions) {
    const a = analyzeSession(s, projects);
    const judged = a.judgements.filter((j) => j.verdict !== 'not_judged');
    const got = judged.length ? judged[judged.length - 1]!.verdict : null;
    const want = TRUTH[askOf(s)];
    if (got && flagged.has(got) && !(want && flagged.has(want))) wrongAlarm++;
    if (want && flagged.has(want) && !(got && flagged.has(got))) missed++;
  }
  assert.equal(wrongAlarm, 0, 'claims flagged that were fine');
  assert.equal(missed, 0, 'bad claims that slipped through');
});
