// Makes a fresh, one-commit copy of the tracked files, with none of this repository's history.
// Use it when you are ready to go public: old commit messages (which contain session links) stay behind.
// It never touches this repository and never pushes anything.
//   node scripts/public-snapshot.mjs <new-empty-folder>
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('Usage: node scripts/public-snapshot.mjs <new-empty-folder>');
  process.exit(2);
}
const dest = resolve(out);
if (existsSync(dest) && readdirSync(dest).length > 0) {
  console.error(`Not empty: ${dest}. Pick a new folder so nothing gets overwritten.`);
  process.exit(1);
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const files = git('.', 'ls-files').split('\n').filter(Boolean);
for (const f of files) {
  mkdirSync(dirname(join(dest, f)), { recursive: true });
  cpSync(f, join(dest, f));
}
const cfg = (k) => {
  try {
    return git('.', 'config', k);
  } catch {
    return '';
  }
};
const name = cfg('user.name') || 'Maintainer';
const email = cfg('user.email') || 'maintainer@users.noreply.github.com';
if (!cfg('user.name') || !cfg('user.email')) console.log('No git author is set here, so a placeholder author was used. Fix it before you publish.');
git(dest, 'init', '-q', '-b', 'main');
git(dest, 'add', '-A');
execFileSync('git', ['-c', `user.name=${name}`, '-c', `user.email=${email}`, 'commit', '-q', '-m', 'Initial commit'], { cwd: dest });
console.log(`Made ${dest}: ${files.length} files, 1 commit, author ${name} <${email}>.`);
console.log('Check that author line before you publish. Nothing was pushed.');
