// Bundle src/cli.ts into one dependency-free file: dist/agenticdone.mjs
import { build } from 'esbuild';
import { readFileSync, chmodSync, statSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
await build({
  entryPoints: ['src/cli.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: 'dist/agenticdone.mjs',
  banner: { js: '#!/usr/bin/env node' },
  define: { __AGENTICDONE_VERSION__: JSON.stringify(version) },
  legalComments: 'none',
});
chmodSync('dist/agenticdone.mjs', 0o755);
console.log(`built dist/agenticdone.mjs (${(statSync('dist/agenticdone.mjs').size / 1024).toFixed(0)} KB), version ${version}`);
