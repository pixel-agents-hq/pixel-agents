/**
 * Generated Worktree names: two words, adjective-noun, kebab case
 * (`brave-otter`). Short enough to read in a label, distinct enough to tell
 * apart, and valid as a folder name and a branch name everywhere.
 */

import { WORKTREE_NAME_MAX_LENGTH, worktreeNameIssue } from '../../core/src/worktreeName.js';

export { WORKTREE_NAME_MAX_LENGTH };

const ADJECTIVES = [
  'amber',
  'bold',
  'brave',
  'bright',
  'brisk',
  'calm',
  'clever',
  'cosy',
  'crisp',
  'dapper',
  'eager',
  'fancy',
  'fleet',
  'gentle',
  'glad',
  'golden',
  'happy',
  'humble',
  'jolly',
  'keen',
  'kind',
  'lively',
  'lucky',
  'mellow',
  'merry',
  'mighty',
  'neat',
  'nimble',
  'noble',
  'plucky',
  'polite',
  'proud',
  'quick',
  'quiet',
  'rapid',
  'rosy',
  'shiny',
  'silver',
  'sleek',
  'snappy',
  'steady',
  'sunny',
  'swift',
  'tidy',
  'trusty',
  'vivid',
  'warm',
  'witty',
  'zesty',
  'zippy',
] as const;

const NOUNS = [
  'badger',
  'beacon',
  'bison',
  'brook',
  'canyon',
  'cedar',
  'comet',
  'coral',
  'crane',
  'dune',
  'falcon',
  'fern',
  'fjord',
  'fox',
  'gecko',
  'glacier',
  'harbor',
  'heron',
  'island',
  'lantern',
  'lark',
  'lynx',
  'maple',
  'meadow',
  'meteor',
  'moose',
  'nebula',
  'oak',
  'orchid',
  'otter',
  'owl',
  'panda',
  'pebble',
  'pine',
  'quail',
  'raven',
  'reef',
  'river',
  'robin',
  'sparrow',
  'spruce',
  'summit',
  'tiger',
  'tulip',
  'valley',
  'walrus',
  'willow',
  'wombat',
  'yak',
  'zebra',
] as const;

/** One generated name. `random` is injectable so a test can pick the words. */
export function randomWorktreeName(random: () => number = Math.random): string {
  const pick = <T>(words: readonly T[]): T => words[Math.floor(random() * words.length)];
  return `${pick(ADJECTIVES)}-${pick(NOUNS)}`;
}

/** Why `name` can't name a Worktree, or null when it can: one folder name
 *  (letters, digits, `.`, `_`, `-`, starting with a letter or digit, never
 *  `..`, never ending `.` or `.lock`) that is also a valid branch name part.
 *  Generated names always pass. */
export function worktreeNameProblem(name: string): string | null {
  switch (worktreeNameIssue(name)) {
    case 'empty':
      return 'Give the worktree a name.';
    case 'too-long':
      return `A worktree name can be at most ${WORKTREE_NAME_MAX_LENGTH} characters.`;
    case 'invalid-chars':
      return 'A worktree name can only use letters, digits, ".", "_" and "-", starting with a letter or digit.';
    case 'invalid-branch':
      return `"${name}" can't be a branch name.`;
    case null:
      return null;
  }
}
