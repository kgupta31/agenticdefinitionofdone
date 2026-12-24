// Tiny glob support for `when.changed`: `*` (inside a folder), `**` (across folders) and `?`.
// Nothing else, on purpose: a rule you cannot read at a glance is a rule you cannot trust.

const MAX_WILDCARDS = 4; // each extra * multiplies worst-case matching time
const countWildcards = (p: string): number => (p.replace(/\*+/g, '*').match(/\*/g) ?? []).length;

/** A plain-language problem with a pattern, or null if it is usable. */
export function checkGlob(p: unknown): string | null {
  if (typeof p !== 'string' || !p.trim()) return 'must be a non-empty text pattern';
  if (p.length > 200) return 'is too long (200 characters at most)';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(p)) return 'contains a control character';
  if (/[[\]{}()!\\]/.test(p)) return 'uses a symbol that is not supported (only * ** and ? are)';
  if (p.startsWith('/')) return 'must be relative to the project folder (no leading /)';
  if (p.startsWith('./') || p.startsWith('../')) return 'must not start with ./ or ../ (write it relative to the project folder, like src/**)';
  if (countWildcards(p) > MAX_WILDCARDS) return `has too many wildcards (${MAX_WILDCARDS} at most)`;
  return null;
}

const MAX_PATH = 1000; // a longer path is not a real project path; it never matches

type Token = { k: 'lit'; c: string } | { k: 'one' } | { k: 'star' } | { k: 'deep' } | { k: 'dirs' };

function tokenize(raw: string): Token[] {
  // Collapse repeats that mean the same thing.
  const pattern = raw.replace(/(?:\*\*\/)+/g, '**/').replace(/\*{3,}/g, '**');
  if (countWildcards(pattern) > MAX_WILDCARDS) throw new Error('glob has too many wildcards');
  const out: Token[] = [];
  // No slash in the pattern: it names a file, wherever it lives.
  if (!pattern.includes('/')) out.push({ k: 'dirs' });
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        i++;
        if (pattern[i + 1] === '/') {
          i++;
          out.push({ k: 'dirs' }); // zero or more whole folders
        } else out.push({ k: 'deep' }); // anything, across folders
      } else out.push({ k: 'star' }); // anything inside one folder
    } else if (c === '?') out.push({ k: 'one' });
    else out.push({ k: 'lit', c });
  }
  return out;
}

/** Match by walking the pattern once over a set of reachable positions: O(pattern x path), no backtracking. */
function matchTokens(tokens: Token[], path: string): boolean {
  const n = path.length;
  if (n > MAX_PATH) return false;
  let cur = new Uint8Array(n + 1);
  cur[0] = 1;
  for (const t of tokens) {
    const next = new Uint8Array(n + 1);
    let any = false;
    if (t.k === 'lit' || t.k === 'one') {
      for (let i = 0; i < n; i++) {
        if (cur[i] && (t.k === 'one' ? path[i] !== '/' : path[i] === t.c)) next[i + 1] = 1;
      }
    } else if (t.k === 'star' || t.k === 'deep') {
      for (let j = 0; j <= n; j++) {
        if (cur[j] || (j > 0 && next[j - 1] && (t.k === 'deep' || path[j - 1] !== '/'))) next[j] = 1;
      }
    } else {
      let seen = false; // some earlier position was reachable
      for (let j = 0; j <= n; j++) {
        if (cur[j] || (seen && path[j - 1] === '/')) next[j] = 1;
        if (cur[j]) seen = true;
      }
    }
    for (let j = 0; j <= n && !any; j++) if (next[j]) any = true;
    if (!any) return false;
    cur = next;
  }
  return cur[n] === 1;
}

/** A compiled pattern. Kept under the old name and `.test` shape so callers did not have to change. */
export function globToRegExp(raw: string): { test: (rel: string) => boolean } {
  const tokens = tokenize(raw);
  return { test: (rel) => matchTokens(tokens, rel) };
}

export function matchesAny(patterns: string[], rel: string): boolean {
  return compilePatterns(patterns)(rel);
}

/** Compile once, test many paths. Throws on a pattern `globToRegExp` refuses. */
export function compilePatterns(patterns: string[]): (rel: string) => boolean {
  const all = patterns.map(tokenize);
  return (rel) => all.some((t) => matchTokens(t, rel));
}

/** A forward-slash path relative to the project root (absolute paths elsewhere are returned as given). */
export function relativePath(root: string | undefined, p: string): string {
  const q = p.replace(/\\/g, '/');
  if (root) {
    const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
    if (q.startsWith(r + '/')) return q.slice(r.length + 1);
  }
  return q.replace(/^\.\//, '');
}
