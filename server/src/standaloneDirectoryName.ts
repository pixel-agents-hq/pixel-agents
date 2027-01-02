/**
 * Names an adopted session in standalone: the label the office shows and the
 * key `areaMappings` uses. Without it the scanners fall back to the last `-`
 * segment of the encoded project dir, so `shop.example.com` reads as `com`.
 *
 * In order: the most specific user-defined Directory holding the session's
 * folder, else the basename of the folder the session was started in.
 * Undefined (no folder to be found) leaves the scanners' own fallback.
 */

import * as fs from 'fs';
import * as path from 'path';

import { listDirectoryLocations, normalizeDirectoryPath } from './directories.js';
import type { DirectoryNameResolver } from './fileWatcher.js';
import { directoryNameFor } from './hostDirectory.js';
import { realPathKey } from './pathKey.js';

/** A transcript's `cwd` is in its first records; never read a whole one. */
const TRANSCRIPT_HEAD_BYTES = 64 * 1024;

/** The first `cwd` a transcript records. */
function transcriptCwd(file: string): string | undefined {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(TRANSCRIPT_HEAD_BYTES);
      const length = fs.readSync(fd, head, 0, head.length, 0);
      const match = /"cwd":("(?:[^"\\]|\\.)*")/.exec(head.toString('utf8', 0, length));
      return match ? (JSON.parse(match[1]) as string) : undefined;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/** The folder the sessions filed under `projectDir` were started in. */
function startFolder(projectDir: string): string | undefined {
  let files: string[];
  try {
    files = fs.readdirSync(projectDir).filter((name) => name.endsWith('.jsonl'));
  } catch {
    return undefined;
  }
  for (const name of files) {
    const cwd = transcriptCwd(path.join(projectDir, name));
    if (cwd) return cwd;
  }
  return undefined;
}

/** The deepest user-defined Directory that is `folder` or holds it. */
function directoryHolding(folder: string): string | undefined {
  const target = realPathKey(folder);
  let best: { name: string; key: string } | undefined;
  for (const { name, path: dirPath } of listDirectoryLocations([])) {
    const key = realPathKey(normalizeDirectoryPath(dirPath));
    const relative = path.relative(key, target);
    const outside =
      relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
    if (!outside && (!best || key.length > best.key.length)) best = { name, key };
  }
  return best?.name;
}

export const standaloneDirectoryName: DirectoryNameResolver = ({ cwd, projectDir }) => {
  const started = projectDir ? startFolder(projectDir) : undefined;
  // The hook's cwd follows `cd`, so it may name a Directory of its own; the
  // start folder is the better plain label.
  const configured =
    (cwd ? directoryHolding(cwd) : undefined) ?? (started ? directoryHolding(started) : undefined);
  if (configured) return configured;
  const folder = started ?? cwd;
  return folder ? directoryNameFor(folder) : undefined;
};
