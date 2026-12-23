// Records the README demos: runs the real built CLI (dist/agenticdone.mjs) on made-up demo data and
// turns its exact output, colours included, into small animated terminal SVGs in docs/assets/.
// Nothing is drawn by hand, so the pictures cannot drift from what the tool really prints.
//
//   npm run demos        (builds first; runs under tsx to share src/demo/data.ts)
//
// The SVGs loop, respect "reduce motion" (they show the finished frame), and carry the full text
// in <title>/<desc> for screen readers.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeDemoHome } from '../src/demo/data.ts';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(repo, 'dist', 'agenticdone.mjs');
const out = join(repo, 'docs', 'assets');
const NOW = '2026-12-20T12:00:00Z';

if (!existsSync(cli)) {
  console.error('dist/agenticdone.mjs is missing: run `npm run build` first (or `npm run demos`, which does both).');
  process.exit(1);
}

const tmp = mkdtempSync(join(tmpdir(), 'agenticdone-demos-'));
const home = join(tmp, 'home');
const { projects } = makeDemoHome(home, Date.parse(NOW));

function agenticdone(args, { cwd = home, input } = {}) {
  const env = { PATH: process.env.PATH ?? '', AGENTICDONE_HOME: home, AGENTICDONE_NOW: NOW, TZ: 'UTC', FORCE_COLOR: '1', LANG: 'en_US.UTF-8' };
  let text;
  try {
    text = execFileSync(process.execPath, [cli, ...args], { cwd, env, input, encoding: 'utf8' });
  } catch (e) {
    text = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  return text.split(home).join('~').replace(/\n+$/, '');
}

const sessionFile = (needle) => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  return walk(join(home, '.claude', 'projects')).find((f) => readFileSync(f, 'utf8').includes(needle));
};

// ---------------------------------------------------------------------------------- scenes
const scenes = [
  {
    file: 'demo-report.svg',
    title: 'agenticdone reads a month of agent sessions and shows which "done" claims were backed by a passing check',
    steps: [{ cmd: 'agenticdone', text: agenticdone([]) }],
  },
  {
    file: 'demo-fix.svg',
    title: 'agenticdone rules writes one paragraph for the agent; agenticdone guard sends the agent back when it claims too early',
    steps: (() => {
      const rules = agenticdone(['rules'], { cwd: projects.crm });
      mkdirSync(join(home, '.claude'), { recursive: true });
      const guard = agenticdone(['guard']);
      const hook = agenticdone(['guard-hook'], {
        input: JSON.stringify({ session_id: 'demo', transcript_path: sessionFile('owner field resets'), stop_hook_active: false, last_assistant_message: 'Fixed! All 48 tests pass.' }),
      });
      const reason = JSON.parse(hook).reason;
      return [
        { cmd: 'agenticdone rules', text: rules },
        { cmd: 'agenticdone guard', text: guard },
        { comment: 'Later, an agent edits src/owner.ts after its last test run, then says "Fixed! All 48 tests pass."', text: '\x1b[33magenticdone → agent:\x1b[0m\n' + wrap(reason.replace(/^agenticdone: /, ''), 84, '  ') },
      ];
    })(),
  },
  {
    file: 'demo-init.svg',
    title: 'agenticdone init learns what "done" means in a project from its own files, without running anything',
    steps: [{ cmd: 'agenticdone init', text: agenticdone(['init'], { cwd: projects.crm }) }],
  },
];

const MAX_COLS = 96;
/** Long plain lines wrap for display, keeping their indent, so the picture stays readable when scaled. */
function softWrap(line) {
  if (plain(line).length <= MAX_COLS || line !== plain(line)) return [line];
  const indent = /^(\s*(?:- )?)/.exec(line)[1].replace('-', ' ');
  const first = wrap(line, MAX_COLS, '').split('\n');
  return [first[0], ...wrap(first.slice(1).join(' '), MAX_COLS, indent).split('\n')];
}

function wrap(raw, width, indent) {
  // keep `code spans` whole: never break inside backticks
  const text = raw.replace(/`[^`]*`/g, (m) => m.replace(/ /g, '\u00a0'));
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if ((line + ' ' + word).trim().length > width - indent.length) {
      lines.push(indent + line.trim());
      line = '';
    }
    line += ' ' + word;
  }
  if (line.trim()) lines.push(indent + line.trim());
  return lines.join('\n').replace(/\u00a0/g, ' ');
}

// ----------------------------------------------------------------------------- ANSI → spans
const COLORS = { 31: '#ff7b72', 32: '#3fb950', 33: '#e3b341', 36: '#79c0ff' };
const FG = '#e6edf3';
const DIM = '#9da7b3';

function parseAnsi(line) {
  const spans = [];
  let state = { color: null, bold: false, dim: false };
  let i = 0;
  let buf = '';
  const flush = () => {
    if (buf) spans.push({ text: buf, ...state });
    buf = '';
  };
  while (i < line.length) {
    const m = /^\x1b\[([0-9;]*)m/.exec(line.slice(i));
    if (m) {
      flush();
      for (const code of m[1].split(';').map(Number)) {
        if (code === 0) state = { color: null, bold: false, dim: false };
        else if (code === 1) state = { ...state, bold: true };
        else if (code === 2) state = { ...state, dim: true };
        else if (COLORS[code]) state = { ...state, color: COLORS[code] };
      }
      i += m[0].length;
    } else {
      buf += line[i++];
    }
  }
  flush();
  return spans;
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

// ---------------------------------------------------------------------------------- render
const FONT = 14;
const LINE = 20;
const CHAR = 8.43; // advance width of a 14px monospace glyph
const PAD_X = 20;
const TOP = 52;

function render(scene) {
  // Timeline: every row knows when it appears. Commands are typed; output rows follow quickly.
  const rows = [];
  let t = 0.6;
  for (const step of scene.steps) {
    if (step.cmd) {
      rows.push({ kind: 'cmd', text: step.cmd, at: t });
      t += step.cmd.length * 0.06 + 0.5;
    }
    if (step.comment) {
      rows.push({ kind: 'comment', text: `# ${step.comment}`, at: t });
      t += 1.4;
    }
    for (const line of step.text.split('\n').flatMap(softWrap)) {
      rows.push({ kind: 'out', text: line, at: t });
      t += line.trim() ? 0.07 : 0.03;
    }
    rows.push({ kind: 'out', text: '', at: t });
    t += 1.2;
  }
  const hold = 6;
  const total = +(t + hold).toFixed(2);
  const cols = Math.max(60, ...rows.map((r) => plain(r.text).length + (r.kind === 'cmd' ? 2 : 0)));
  const width = Math.ceil(cols * CHAR + PAD_X * 2);
  const height = TOP + rows.length * LINE + 16;
  const pct = (s) => ((s / total) * 100).toFixed(2);

  const css = [];
  const body = [];
  rows.forEach((row, i) => {
    const y = TOP + i * LINE;
    const show = pct(row.at);
    css.push(`.r${i}{animation-name:k${i}}@keyframes k${i}{0%,${show}%{opacity:0}${(+show + 0.01).toFixed(2)}%,97%{opacity:1}100%{opacity:0}}`);
    if (row.kind === 'cmd') {
      // typed one character at a time
      const chars = [...row.text].map((ch, j) => {
        const at = pct(row.at + j * 0.06);
        css.push(`.c${i}_${j}{animation-name:k${i}_${j}}@keyframes k${i}_${j}{0%,${at}%{opacity:0}${(+at + 0.01).toFixed(2)}%,97%{opacity:1}100%{opacity:0}}`);
        return `<tspan class="a c${i}_${j}">${esc(ch)}</tspan>`;
      });
      body.push(`<text x="${PAD_X}" y="${y}" class="a r${i}"><tspan fill="#3fb950">$</tspan> <tspan fill="${FG}" font-weight="bold">${chars.join('')}</tspan></text>`);
    } else if (row.kind === 'comment') {
      body.push(`<text x="${PAD_X}" y="${y}" class="a r${i}" fill="${DIM}" font-style="italic">${esc(row.text)}</text>`);
    } else if (row.text) {
      const spans = parseAnsi(row.text)
        .map((s) => `<tspan fill="${s.dim ? DIM : s.color ?? FG}"${s.bold ? ' font-weight="bold"' : ''}>${esc(s.text)}</tspan>`)
        .join('');
      body.push(`<text x="${PAD_X}" y="${y}" class="a r${i}">${spans}</text>`);
    }
  });

  const transcript = scene.steps
    .map((s) => [s.cmd ? `$ ${s.cmd}` : `# ${s.comment}`, plain(s.text)].join('\n'))
    .join('\n\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="t d">
<title id="t">${esc(scene.title)}</title>
<desc id="d">${esc(transcript)}</desc>
<style>
text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;font-size:${FONT}px;white-space:pre}
.a{opacity:0;animation-duration:${total}s;animation-iteration-count:infinite;animation-timing-function:step-end}
${css.join('\n')}
@media (prefers-reduced-motion:reduce){.a{animation:none;opacity:1}}
</style>
<rect width="${width}" height="${height}" rx="10" fill="#0d1117"/>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="none" stroke="#30363d"/>
<circle cx="20" cy="18" r="6" fill="#ff5f57"/><circle cx="40" cy="18" r="6" fill="#febc2e"/><circle cx="60" cy="18" r="6" fill="#28c840"/>
<text x="${width / 2}" y="22" text-anchor="middle" fill="${DIM}" style="font-size:12px">made-up demo data · real agenticdone output</text>
${body.join('\n')}
</svg>
`;
}

mkdirSync(out, { recursive: true });
for (const scene of scenes) {
  const svg = render(scene);
  writeFileSync(join(out, scene.file), svg);
  console.log(`wrote docs/assets/${scene.file} (${(svg.length / 1024).toFixed(0)} KB)`);
}
rmSync(tmp, { recursive: true, force: true });
