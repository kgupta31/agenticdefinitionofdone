// Anything quoted from a transcript passes through here before it is printed.

const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b[rs]k_live_[A-Za-z0-9]{16,}/g,
  /\bgsk_[A-Za-z0-9]{20,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@]+@/gi, // URL with password
  /\b(?:password|passwd|secret|token|api[_-]?key)\s*[=:]\s*["']?[^\s"']{6,}/gi,
];

/** Control characters (including ESC, which starts terminal commands) never reach the screen. */
export function stripControls(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
}

/** Longest stretch of one message that is examined; anything past it is cut before the pattern scan, so hostile input stays fast. */
const MAX_SCAN = 8000;

export function redact(text: string, max = 160): string {
  let out = stripControls(text.length > MAX_SCAN ? text.slice(0, MAX_SCAN) : text);
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > max ? out.slice(0, max - 1).trimEnd() + '…' : out;
}
