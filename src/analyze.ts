// The shared pipeline: session → project profile + definition of done → verdicts.
// The history report and the live guard both call this, so they always agree.

import type { CheckKind, Judgement, Session } from './model/events.ts';
import { buildProfile, inProjectStyle, profileClassifier } from './project/profile.ts';
import type { Profile } from './project/profile.ts';
import { loadChecklist } from './dod/load.ts';
import type { Checklist } from './dod/load.ts';
import { judgeSession, quietUnverifiedTurns } from './verdict/engine.ts';
import type { Classifier } from './verdict/engine.ts';

export type Analysis = {
  session: Session;
  judgements: Judgement[];
  quietTurns: number;
  checklist: Checklist;
  /** The project's own command for each check kind, to suggest when a check never ran. */
  suggestions: Partial<Record<CheckKind, string>>;
  /** The project-aware command classifier used for these verdicts (the status bar reuses it). */
  classify: Classifier;
};

/** Pick the simplest command the project defines for each kind (shortest wins: `npm test` over `npm run test:all`). */
export function suggestCommands(profile: Profile): Partial<Record<CheckKind, string>> {
  const out: Partial<Record<CheckKind, string>> = {};
  const entries = [...profile.commands].filter(([cmd]) => inProjectStyle(profile, cmd)).sort((a, b) => a[0].length - b[0].length);
  for (const kind of ['test', 'typecheck'] as CheckKind[]) {
    const hit = entries.find(([, kinds]) => kinds.length === 1 && kinds[0] === kind) ?? entries.find(([, kinds]) => kinds.includes(kind));
    if (hit) out[kind] = hit[0];
  }
  return out;
}

export class ProjectCache {
  private cache = new Map<string, { profile: Profile; checklist: Checklist }>();
  get(root: string | undefined) {
    const key = root ?? '';
    let hit = this.cache.get(key);
    if (!hit) {
      const profile = buildProfile(root ?? '/nonexistent-agenticdone-root');
      hit = { profile, checklist: loadChecklist(root, profile) };
      this.cache.set(key, hit);
    }
    return hit;
  }
}

export function analyzeSession(session: Session, projects = new ProjectCache()): Analysis {
  const { profile, checklist } = projects.get(session.cwd);
  const classify = profileClassifier(profile);
  return {
    session,
    judgements: judgeSession(session, checklist.items, classify),
    quietTurns: quietUnverifiedTurns(session, classify),
    checklist,
    suggestions: suggestCommands(profile),
    classify,
  };
}
