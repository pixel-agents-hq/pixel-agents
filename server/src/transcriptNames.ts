/**
 * What a provider's transcript files are called: the suffix its
 * `sessionFilePattern` gives them, and the name of one session's transcript.
 */

/** `'*.jsonl'` → `'.jsonl'`; any other pattern is returned whole and used as
 *  a literal suffix. No pattern → `''`, which matches every file, so a
 *  provider that doesn't declare one still gets scanned here. */
export function transcriptSuffix(pattern: string | undefined): string {
  if (pattern === undefined) return '';
  return pattern.startsWith('*') ? pattern.slice(1) : pattern;
}

/** The file name of session `sessionId`'s transcript under `pattern`. */
export function transcriptFileName(sessionId: string, pattern: string | undefined): string {
  return `${sessionId}${transcriptSuffix(pattern)}`;
}
