/**
 * The longest name a user may give a Worktree (it is a folder name and part
 * of a branch name, and shows in labels).
 */
export const WORKTREE_NAME_MAX_LENGTH = 64;

export type WorktreeNameIssue = 'empty' | 'too-long' | 'invalid-chars' | 'invalid-branch';

/**
 * The ONE validation rule for a Worktree name, shared by server and office:
 * one folder name (letters, digits, `.`, `_`, `-`, starting with a letter or
 * digit, never `..`, never ending `.` or `.lock`) that is also a valid branch
 * name part. Generated names always pass.
 *
 * Pure: no store, no DOM, no filesystem.
 */
export function worktreeNameIssue(name: string): WorktreeNameIssue | null {
  if (name.length === 0) return 'empty';
  if (name.length > WORKTREE_NAME_MAX_LENGTH) return 'too-long';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return 'invalid-chars';
  if (name.includes('..') || name.endsWith('.') || name.toLowerCase().endsWith('.lock')) {
    return 'invalid-branch';
  }
  return null;
}
