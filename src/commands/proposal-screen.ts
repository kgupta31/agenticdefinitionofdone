// The proposal as plain text, shared by `init` (full) and the first-run offer (short), so both use the same words.

import type { Proposal, ProposedItem } from '../project/propose.ts';

export const TITLES = {
  always: 'Always required',
  certain: 'Required only for certain changes',
  suggested: 'Suggested, off until you turn them on',
  gaps: 'Gaps I noticed',
} as const;

const BLURBS = {
  always: 'The agent should not say "done" until these pass.',
  certain: 'These only count when the agent changed matching files.',
  suggested: 'To turn one on, remove "off": true from it in the file.',
  gaps: 'Advice only. Nothing was added for these.',
} as const;

/** Lines for the four sections. `short` drops the explanations and the "why" lines. */
export function proposalSections(proposal: Proposal, short: boolean): string[] {
  const items = proposal.items;
  const always = items.filter((i) => !i.off && !i.when && !i.also);
  const certain = items.filter((i) => !i.off && (i.when || i.also));
  const suggested = items.filter((i) => i.off);
  const nameW = Math.max(0, ...items.map((i) => i.name.length));
  const runOf = (i: ProposedItem) => i.run ?? (i.also ? 'a test file must change too' : '');
  const runW = Math.max(0, ...items.map((i) => runOf(i).length));
  const out: string[] = [];
  const section = (title: string, blurb: string, list: ProposedItem[], status: (i: ProposedItem) => string) => {
    if (!list.length) return;
    out.push(title);
    if (!short) out.push(`  ${blurb}`);
    for (const i of list) {
      out.push(`  ${i.name.padEnd(nameW)}  ${runOf(i).padEnd(runW)}  ${status(i)}`);
      const why = proposal.reasons[i.name];
      if (why && !short) out.push(`  ${''.padEnd(nameW)}  why: ${why}`);
    }
    out.push('');
  };
  section(TITLES.always, BLURBS.always, always, () => 'required');
  section(TITLES.certain, BLURBS.certain, certain, (i) => `required when ${(i.when?.changed ?? []).join(', ')} changes`);
  section(TITLES.suggested, BLURBS.suggested, suggested, () => 'off');
  if (proposal.gaps.length) {
    out.push(TITLES.gaps);
    if (!short) out.push(`  ${BLURBS.gaps}`);
    for (const g of proposal.gaps) out.push(`  - ${g}`);
    out.push('');
  }
  return out;
}
