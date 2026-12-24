// Renders docs/assets/demo-bar.svg from the status bar's REAL output (renderBar), so the picture can never
// drift from the product. Run with: npm run demos
import { writeFileSync } from 'node:fs';
import { renderBar } from '../src/progress.ts';

const base = { backed: 0, total: 3, items: [], unbackedClaim: false };
const rows = [
  ['Starting out, nothing changed yet', { stage: 'exploring', percent: null, detail: 'no code changed yet', ...base }],
  ['The agent edited code, no checks run yet', { stage: 'changing', percent: 0, backed: 0, total: 3, detail: 'no checks run yet', unbackedClaim: false, items: [] }],
  ['Some checks passed, one still to run', { stage: 'checking', percent: 67, backed: 2, total: 3, detail: 'lint still to run', unbackedClaim: false, items: [] }],
  ['A check failed and the agent said "done"', { stage: 'fixing', percent: 33, backed: 1, total: 3, detail: 'tests failed', unbackedClaim: true, items: [] }],
  ['Every check passed after the last change', { stage: 'ready', percent: 100, backed: 3, total: 3, detail: 'all green since the last change', unbackedClaim: false, items: [] }],
];

const v = [0, 95, 135, 175, 215, 255];
const xterm = (n) => (n >= 232 ? Array(3).fill(8 + (n - 232) * 10) : n < 16 ? [200, 200, 200] : [v[Math.floor((n - 16) / 36)], v[Math.floor(((n - 16) % 36) / 6)], v[(n - 16) % 6]]);
const rgb = (c) => `rgb(${c.join(',')})`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** ANSI line -> [{text, fg, bg, bold, dim}] */
function parse(line) {
  const out = [];
  let st = {};
  for (const part of line.split(/(\x1b\[[0-9;]*m)/)) {
    const m = part.match(/^\x1b\[([0-9;]*)m$/);
    if (m) {
      const c = (m[1] || '0').split(';').map(Number);
      for (let i = 0; i < c.length; i++) {
        if (c[i] === 0) st = {};
        else if (c[i] === 1) st = { ...st, bold: true };
        else if (c[i] === 2) st = { ...st, dim: true };
        else if (c[i] === 30) st = { ...st, fg: [0, 0, 0] };
        else if (c[i] === 31) st = { ...st, fg: [255, 95, 95] };
        else if (c[i] === 38) { st = { ...st, fg: xterm(c[i + 2]) }; i += 2; }
        else if (c[i] === 48) { st = { ...st, bg: xterm(c[i + 2]) }; i += 2; }
      }
    } else if (part) out.push({ text: part, ...st });
  }
  return out;
}

const CW = 8.4, LH = 24, PAD = 20, W = 880;
let y = 34;
let body = '';
rows.forEach(([caption, p]) => {
  body += `<text x="${PAD}" y="${y}" class="cap">${esc(caption)}</text>`;
  y += LH - 2;
  body += `<rect x="${PAD - 8}" y="${y - 16}" width="${W - 2 * PAD + 16}" height="24" rx="5" fill="#181825"/>`;
  let x = PAD;
  for (const s of parse(renderBar(p, true))) {
    const w = [...s.text].length * CW;
    if (s.bg) body += `<rect x="${x}" y="${y - 14}" width="${w}" height="20" fill="${rgb(s.bg)}"/>`;
    const fill = s.fg ? rgb(s.fg) : '#cdd6f4';
    body += `<text x="${x}" y="${y}" xml:space="preserve" fill="${fill}"${s.bold ? ' font-weight="700"' : ''}${s.dim ? ' opacity=".5"' : ''} textLength="${w}" lengthAdjust="spacing">${esc(s.text)}</text>`;
    x += w;
  }
  y += LH + 14;
});
const H = y;
writeFileSync(
  new URL('../docs/assets/demo-bar.svg', import.meta.url),
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="The agenticdone status bar in five stages: exploring, changing code with no checks run, checking with 2 of 3 checks passed, needs fixing after a failed check and an unproven done claim, and passing with all checks green.">
<style>text{font:14px ui-monospace,Menlo,Consolas,monospace}.cap{fill:#a6adc8;font:13px ui-sans-serif,system-ui,sans-serif}</style>
<rect width="${W}" height="${H}" rx="10" fill="#1e1e2e"/>${body}</svg>\n`,
);
console.log(`wrote docs/assets/demo-bar.svg`);
