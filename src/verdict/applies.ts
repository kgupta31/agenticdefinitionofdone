// Which checklist items apply to this session, and companion items. Pure: events in, answers out.

import { isRelevantChange } from '../changes/relevant.ts';
import { compilePatterns, relativePath } from '../changes/glob.ts';
import { isTestFile, isTestFileName } from '../changes/testfiles.ts';
import type { ChecklistItem, Event, ItemJudgement } from '../model/events.ts';

/** Project-relative paths of every real, relevant change so far (each path once). */
export function relativeChanges(events: Event[], cwd: string | undefined): string[] {
  const out = new Set<string>();
  for (const e of events) if (e.kind === 'change' && e.netEffect && isRelevantChange(e.path, cwd)) out.add(relativePath(cwd, e.path));
  return [...out];
}

// One compiled tester per `when.changed` array; null means a pattern the matcher refuses.
const compiled = new WeakMap<string[], ((rel: string) => boolean) | null>();
function tester(patterns: string[]): ((rel: string) => boolean) | null {
  let t = compiled.get(patterns);
  if (t === undefined) {
    try {
      t = compilePatterns(patterns);
    } catch {
      t = null;
    }
    compiled.set(patterns, t);
  }
  return t;
}

const testFile = (p: string, rootKnown: boolean) => (rootKnown ? isTestFile(p) : isTestFileName(p));

/**
 * Does this item count for the session? A companion item needs at least one non-test change.
 * `when`: only if a changed file matches; if the project root is unknown we cannot tell what is
 * inside the project, so any change makes it apply. A pattern the matcher refuses also counts as
 * applying: skipping a rule we cannot read would silently stop checking it.
 */
export function applies(item: ChecklistItem, rel: string[], rootKnown = true): boolean {
  const pool = item.also ? rel.filter((p) => !testFile(p, rootKnown)) : rel;
  if (item.also && pool.length === 0) return false;
  if (!item.when) return true;
  if (!rootKnown) return pool.length > 0;
  const test = tester(item.when.changed);
  return test === null ? pool.length > 0 : pool.some(test);
}

export function judgeCompanion(item: ChecklistItem, rel: string[], rootKnown = true): ItemJudgement {
  return rel.some((p) => testFile(p, rootKnown))
    ? { item, result: 'backed', changedAfter: [] }
    : { item, result: 'no_run', changedAfter: [], why: 'companion' };
}
