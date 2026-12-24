// Is this project-relative path a test file? Shapes only; no project knowledge is hard-coded.

const SHAPES: RegExp[] = [
  /(^|\/)(tests?|__tests__|specs?)\//i,
  /\.(test|spec)\.[a-z0-9]+$/i,
  /_(test|spec)\.(go|py|rb|rs|exs?|jsx?|tsx?|mjs|cjs)$/i,
  /(^|\/)test_[^/]+\.py$/i,
  /[a-z0-9](Test|Tests|Spec)\.(java|kt|cs|swift|php|scala)$/,
];

export function isTestFile(rel: string): boolean {
  const p = rel.replace(/\\/g, '/');
  return SHAPES.some((re) => re.test(p));
}

/** Test-file by the file's own name only, ignoring folders. For paths whose project root is unknown. */
export function isTestFileName(path: string): boolean {
  const name = path.replace(/\\/g, '/').split('/').pop() ?? '';
  return SHAPES.slice(1).some((re) => re.test(name));
}
