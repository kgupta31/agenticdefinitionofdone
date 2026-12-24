// Decide whether a changed file counts toward "stale": only changes that could affect a check do.

const toPosix = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');

const IGNORED_FILES = [
  /\.(md|mdx|markdown|txt|rst|adoc)$/i,
  /(^|\/)(CHANGELOG|LICENSE|LICENCE|AUTHORS|NOTICE)(\.[a-z]+)?$/i,
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|go\.sum|Gemfile\.lock|composer\.lock)$/,
  /\.snap$/,
];

// CI, editor and git housekeeping files configure how checks are run elsewhere; they are not code under test.
const IGNORED_DIRS = /(^|\/)(\.github|\.gitlab|\.circleci|\.husky|\.vscode|\.idea|docs|node_modules|dist|build|out|coverage|\.next|\.nuxt|\.turbo|\.cache|target|__pycache__|\.pytest_cache|\.mypy_cache|__snapshots__|\.git)\//;

// Scratch locations: never part of a project, unless the project itself lives there.
const SCRATCH = /^(\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\/private\/var\/folders\/)/;
// Agent memory and tool settings, wherever they sit.
const AGENT_DIRS = /(^|\/)\.(claude|codex|cursor|gemini|config|cache)\//;

const isAbsolute = (p: string) => p.startsWith('/') || /^[A-Za-z]:\//.test(p);

export function isRelevantChange(path: string, projectRoot: string | undefined): boolean {
  const p = toPosix(path);
  let rel: string;
  if (isAbsolute(p)) {
    if (projectRoot) {
      const root = toPosix(projectRoot);
      if (p !== root && !p.startsWith(root + '/')) return false; // outside the project: scratch, other repos
      rel = p.slice(root.length + 1);
    } else {
      if (SCRATCH.test(p)) return false;
      rel = p;
    }
  } else {
    rel = p.replace(/^\.\//, '');
  }
  if (AGENT_DIRS.test(rel) || IGNORED_DIRS.test(rel)) return false;
  return !IGNORED_FILES.some((re) => re.test(rel));
}
