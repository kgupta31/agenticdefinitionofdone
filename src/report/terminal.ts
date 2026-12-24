// The human report. Plain words, aligned, one headline number, colour only on a real terminal.

import type { Agent } from '../model/events.ts';
import type { Catch, Ratio, Summary } from './summarize.ts';

export type RenderOptions = { color: boolean; tz?: string; home?: string; all?: Catch[]; allProjects?: boolean; hasDefinition?: boolean };

const AGENT: Record<Agent, string> = { 'claude-code': 'Claude Code', codex: 'Codex' };

function palette(on: boolean) {
  const wrap = (code: string) => (s: string) => (on ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { green: wrap('32'), red: wrap('31'), yellow: wrap('33'), dim: wrap('2'), bold: wrap('1'), cyan: wrap('36') };
}

const pad = (n: number, w = 3) => String(n).padStart(w);
const fmtRatio = (r: Ratio) => `${r.unbacked}/${r.checkable}${r.pct !== null ? ` (${r.pct}%)` : ''}`;

function time(at: number, tz?: string, withDate = false): string {
  const d = new Date(at);
  const opts: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz };
  if (withDate) Object.assign(opts, { month: 'short', day: 'numeric' });
  return new Intl.DateTimeFormat('en-US', opts).format(d);
}

const tilde = (s: string, home?: string) => (home && s.includes(home) ? s.split(home).join('~') : s);

export function renderCatch(c: Catch, o: RenderOptions, title = 'Worst catch'): string[] {
  const p = palette(o.color);
  const lines = [p.bold(`${title} · ${time(c.at, o.tz, true)} · ${c.project} · ${AGENT[c.agent]}`)];
  for (const e of c.timeline) {
    const mark = e.kind === 'run' ? (e.ok === true ? p.green('✔') : e.ok === false ? p.red('✖') : p.yellow('?')) : ' ';
    lines.push(`  ${p.dim(time(e.at, o.tz))}  ${mark} ${e.kind === 'claim' ? p.bold(e.label) : e.label}`);
  }
  if (c.missing.length) lines.push(`  Missing: ${c.missing.map((m) => `${m.name} (${m.detail})`).join(' · ')}`);
  if (o.all && c.skipped?.length) lines.push(p.dim(`  Not needed (no matching change): ${c.skipped.join(', ')}`));
  if (c.rerun) {
    lines.push(`  Re-run now:  ${p.cyan(tilde(c.rerun, o.home))}`);
    lines.push(p.dim(`               (checks today's code, not the code at the time of the claim)`));
  }
  return lines;
}

export function renderTerminal(s: Summary, o: RenderOptions): string {
  const p = palette(o.color);
  const out: string[] = [];
  const agents = (Object.entries(s.sessions.byAgent) as [Agent, number][]).map(([a, n]) => `${AGENT[a]} ${n}`).join(' · ');
  out.push(`${p.bold('agenticdone')} · checked ${s.sessions.total} agent session${s.sessions.total === 1 ? '' : 's'} from the last ${s.days === 1 ? 'day' : `${s.days} days`}`);
  if (agents) out.push(`        ${p.dim(agents)}`);
  if (o.allProjects && s.projects > 1) out.push(`        ${p.dim(`across ${s.projects} projects. For just one: cd into it and run  agenticdone --project .`)}`);
  out.push('');

  if (s.claims === 0) {
    out.push(`No "done" or "tests pass" claims found. Nothing to check yet.`);
    out.push(p.dim(`Claims are only checked when the agent changed code in that turn.`));
    return out.join('\n') + '\n';
  }

  const c = s.counts;
  const unverified = c.stale + c.no_run;
  out.push(`Your agents said "done" or that checks pass ${p.bold(String(s.claims))} time${s.claims === 1 ? '' : 's'}.`);
  out.push('');
  out.push(`  ${p.green('✔')}${pad(c.backed)}  backed           every required check passed after the last change`);
  out.push(`  ${p.red('✖')}${pad(c.contradicted)}  contradicted     a required check's last run failed`);
  const parts = [c.stale ? `code changed after a check passed (${c.stale})` : '', c.no_run ? `a check never ran (${c.no_run})` : ''].filter(Boolean);
  out.push(`  ${p.red('✖')}${pad(unverified)}  unverified       ${parts.join(' · ') || 'none'}`);
  out.push(`  ${p.yellow('?')}${pad(c.unknown)}  could not check  the run's result was not visible (piped, backgrounded, cut off)`);
  if (s.noChecklist) out.push(`   ${pad(s.noChecklist)}  ${p.dim('"done" in projects with no checks found (not counted) · run: agenticdone init')}`);
  out.push('');

  const head = `Unverified or contradicted: ${s.overall.unbacked} of ${s.overall.checkable} checkable claims`;
  out.push(`  ${p.bold(s.overall.pct !== null ? `${head} (${s.overall.pct}%)` : head)}`);
  if (s.overall.pct === null) out.push(p.dim(`  (percentages appear from 15 claims up)`));
  if (!s.reliable) {
    out.push(p.yellow(`  ! ${Math.round(s.unknownShare * 100)}% of claims could not be checked, so treat this number as rough.`));
  }
  if (s.byAgent.length > 1) out.push(`  By agent:  ${s.byAgent.map((a) => `${AGENT[a.agent]} ${fmtRatio(a)}`).join(' · ')}`);
  if (s.byModel.length) out.push(`  By model:  ${s.byModel.map((m) => `${m.model} ${fmtRatio(m)}`).join(' · ')}`);
  if (s.trend) out.push(`  Trend:     last 7 days ${fmtRatio(s.trend.recent)} · before that ${fmtRatio(s.trend.earlier)}`);
  if (s.beforeAfter) {
    const { before, after, since } = s.beforeAfter;
    out.push(p.bold(`  Since your fix (${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: o.tz }).format(new Date(since))}): ${fmtRatio(after)} unbacked, before it: ${fmtRatio(before)}`));
  }
  if (s.quietTurns) {
    out.push(p.dim(`  Also: ${s.quietTurns} turn${s.quietTurns === 1 ? '' : 's'} ended with code changed after the last test run, without any claim.`));
  }
  for (const w of s.warnings) out.push(p.yellow(`  ! ${w}`));
  if (s.unreadableLines) out.push(p.dim(`  ${s.unreadableLines} log line${s.unreadableLines === 1 ? '' : 's'} could not be read and were skipped.`));
  out.push('');

  if (o.all) {
    for (const item of o.all) {
      out.push(...renderCatch(item, o, item.verdict === 'backed' ? 'Backed' : item.verdict === 'unknown' ? 'Could not check' : item.verdict === 'contradicted' ? 'Contradicted' : 'Unverified'));
      out.push('');
    }
  } else if (s.worst) {
    out.push(...renderCatch(s.worst, o));
    out.push('');
  }

  out.push(p.bold('Next'));
  if (!o.all) out.push(`  ${p.cyan('agenticdone --all')}     see every claim, newest first`);
  out.push(`  ${p.cyan('agenticdone rules')}     fix it with one paragraph in your agent's instructions`);
  out.push(`  ${p.cyan('agenticdone guard')}     catch it live in Claude Code`);
  if (!o.hasDefinition) out.push(`  ${p.cyan('agenticdone init')}      write down this project's definition of done`);
  return out.join('\n') + '\n';
}
