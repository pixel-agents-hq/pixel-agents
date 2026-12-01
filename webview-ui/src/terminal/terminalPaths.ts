import {
  TERMINAL_FILES_API_PREFIX,
  TERMINAL_PATH_MAX_LENGTH,
  TERMINAL_PATHS_PER_REQUEST_MAX,
  TERMINAL_PATHS_REVEAL_SUFFIX,
  TERMINAL_PATHS_SUFFIX,
} from '../../../core/src/constants.js';
import { TERMINAL_PATH_CHECK_TTL_MS, TERMINAL_PATH_RUN_PATTERN } from '../constants.js';
import type { CellPos } from './selectionMath.js';
import type { TerminalBufferLike } from './terminalLinks.js';
import { logicalLine } from './terminalLinks.js';

/**
 * Paths printed in the terminal, the DOM-free part: which runs of a line are
 * worth asking the server about, where to ask, and how long an answer holds.
 * A run becomes a link only once the server said it names a file or folder on
 * its disk, and only in an office opened on the server's own machine: a click
 * shows it in that machine's file manager (pathLinks.ts is the xterm half).
 */

/** A run of a line that may be a path: its text and where it sits in the line. */
export interface PathCandidate {
  path: string;
  from: number;
  to: number;
}

/** A candidate on screen: its text and the cells it starts and ends on. */
export interface TerminalPath {
  path: string;
  start: CellPos;
  end: CellPos;
}

/**
 * The runs of `text` that may be paths: anything holding a folder separator
 * that is not a URL, without what programs put after a path (a `:12:3`
 * position, a sentence's punctuation) or before it (Claude Code's `@`).
 * `and/or` passes too: the server's answer sorts those out.
 */
export function pathCandidates(text: string): PathCandidate[] {
  const found: PathCandidate[] = [];
  for (const match of text.matchAll(TERMINAL_PATH_RUN_PATTERN)) {
    let run = match[0];
    if (run.includes('://')) continue;
    let from = match.index;
    if (run.startsWith('@')) {
      run = run.slice(1);
      from += 1;
    }
    run = run.replace(/[.:!?]+$/, '').replace(/(:\d+){1,2}$/, '');
    // A separator, and something besides separators and dots (not "/", "../..").
    if (!/[\\/]/.test(run) || !/[^\\/.~]/.test(run)) continue;
    if (run.length > TERMINAL_PATH_MAX_LENGTH) continue;
    found.push({ path: run, from, to: from + run.length - 1 });
  }
  return found;
}

/** Every path candidate on the line row `row` belongs to (wrapped either way,
 *  like a URL: Claude Code breaks a long path across rows too). */
export function pathsOnLine(buffer: TerminalBufferLike, row: number, cols: number): TerminalPath[] {
  const { text, cells } = logicalLine(buffer, row, cols);
  return pathCandidates(text).map(({ path, from, to }) => ({
    path,
    start: cells[from],
    end: cells[to],
  }));
}

/** Where the server is asked which printed paths exist on its disk. */
export function terminalPathsUrl(agentId: number, token: string): string {
  const query = new URLSearchParams({ token });
  return `${TERMINAL_FILES_API_PREFIX}/${String(agentId)}${TERMINAL_PATHS_SUFFIX}?${query.toString()}`;
}

/** Where the server is asked to show a path in its file manager. */
export function terminalPathRevealUrl(agentId: number, token: string): string {
  const query = new URLSearchParams({ token });
  return `${TERMINAL_FILES_API_PREFIX}/${String(agentId)}${TERMINAL_PATHS_SUFFIX}${TERMINAL_PATHS_REVEAL_SUFFIX}?${query.toString()}`;
}

/** The texts the server said exist, from a `paths` answer (`{ existing }`). */
export function existingPathsOf(answer: unknown): string[] {
  const existing = (answer as { existing?: unknown } | null)?.existing;
  return Array.isArray(existing) ? existing.filter((text) => typeof text === 'string') : [];
}

/**
 * Which printed paths exist, asked of the server once per text and kept for a
 * moment (a hover asks for its whole line on every row it crosses, and the
 * next row is asked while the first is still unanswered). `ask` sends the
 * texts and resolves with the ones that exist, or null when the server could
 * not be asked: nothing is kept then, and the next hover asks again.
 */
export class PathChecks {
  /** Each text's answer (null: the server could not be asked), pending or in. */
  private readonly known = new Map<string, { exists: Promise<boolean | null>; at: number }>();
  private readonly ask: (paths: string[]) => Promise<string[] | null>;
  private readonly now: () => number;

  constructor(ask: (paths: string[]) => Promise<string[] | null>, now: () => number = Date.now) {
    this.ask = ask;
    this.now = now;
  }

  /** The ones of `paths` that exist. No more than a request may carry are
   *  asked about at once; the rest wait for the next hover. */
  async existing(paths: readonly string[]): Promise<Set<string>> {
    const at = this.now();
    for (const [text, answer] of this.known) {
      if (at - answer.at >= TERMINAL_PATH_CHECK_TTL_MS) this.known.delete(text);
    }
    const unknown = [...new Set(paths.filter((text) => !this.known.has(text)))].slice(
      0,
      TERMINAL_PATHS_PER_REQUEST_MAX,
    );
    if (unknown.length > 0) {
      const answer = this.ask(unknown).catch(() => null);
      for (const text of unknown) {
        const exists = answer.then((found) => (found === null ? null : found.includes(text)));
        const entry = { exists, at };
        this.known.set(text, entry);
        // An answer that never came is not one: forget it, unless asked again since.
        void exists.then((value) => {
          if (value === null && this.known.get(text) === entry) this.known.delete(text);
        });
      }
    }
    const answers = await Promise.all(
      paths.map(async (text) => (await this.known.get(text)?.exists) === true),
    );
    return new Set(paths.filter((_, i) => answers[i]));
  }
}

/** What the host's file manager is called, by the browser's platform (the
 *  browser is on the host wherever a path is a link). */
export function fileManagerName(platform: string): string {
  if (/mac/i.test(platform)) return 'Finder';
  if (/win/i.test(platform)) return 'File Explorer';
  return 'the file manager';
}
