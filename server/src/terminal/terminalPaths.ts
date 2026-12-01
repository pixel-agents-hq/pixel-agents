/**
 * Paths printed in a terminal, on the host's side: which of them name a file
 * or folder on this disk, and showing one in the host's file manager (Finder
 * on a Mac). The office asks only from a browser on this machine (the routes
 * are in terminalRoutes.ts, under a loopback Host): anywhere else the file
 * manager would open on a screen the user is not looking at.
 *
 * Terminal output is untrusted (an agent prints fetched web content), so a
 * path is only ever SHOWN in its folder, never opened: opening would run an
 * app bundle or a script. And it is shown only when it exists, as an absolute
 * path this module built, so nothing printed can become an option of the
 * command that shows it.
 */

import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { PATH_EXISTS_TIMEOUT_MS, PROCESS_CWD_LOOKUP_TIMEOUT_MS } from '../constants.js';

/** A command and its arguments, run with no shell. `verbatim`: the arguments
 *  are the command line as written (Windows), not quoted again by Node. */
export interface RevealCommand {
  file: string;
  args: string[];
  verbatim?: boolean;
}

/**
 * Whether looking at `location` (absolute) would reach out to another
 * machine: a Windows UNC or device path (`\\host\share`: opening one sends
 * the user's network login to that host), or the automounter's `/net/<host>`.
 * A printed path only has to be hovered to be looked at, so these are never
 * looked at.
 */
function reachesAnotherMachine(location: string, platform: NodeJS.Platform): boolean {
  if (platform === 'win32') return /^[\\/]{2}/.test(location);
  return location === '/net' || location.startsWith('/net/');
}

/**
 * Where `text` may be on this disk, most likely first: itself when absolute,
 * under the home folder when it starts with `~`, else under each of `bases`
 * (the folders the terminal's program may be printing from).
 */
export function pathLocations(
  text: string,
  bases: readonly string[],
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string[] {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  if (text === '' || text.includes('\0')) return [];
  let locations: string[];
  if (text === '~') locations = [home];
  else if (text.startsWith('~/') || text.startsWith('~\\')) {
    locations = [paths.join(home, text.slice(2))];
  } else if (paths.isAbsolute(text)) locations = [paths.normalize(text)];
  else
    locations = bases.filter((base) => paths.isAbsolute(base)).map((b) => paths.resolve(b, text));
  return [...new Set(locations)].filter((location) => !reachesAnotherMachine(location, platform));
}

/** Whether a printed path is looked for under the terminal's folders (and so
 *  whether they need finding out at all). */
export function isRelativePath(
  text: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  return !text.startsWith('~') && !paths.isAbsolute(text);
}

/**
 * The folders a relative path printed in a terminal is looked for under,
 * likeliest first. A PC shell's commands print from where its user is now
 * (`live`, the folder its process is in), else where it started. An agent's
 * CLI keeps its own idea of its folder and never moves its process, so the
 * folder it last reported and its Worktree come before `live` (which is where
 * it was launched).
 */
export function printingFolders(
  live: string | null,
  known: { shellStartedIn?: string; agentFolder?: string; agentWorktree?: string },
): string[] {
  const folders =
    known.shellStartedIn !== undefined
      ? [live, known.shellStartedIn]
      : [known.agentFolder, known.agentWorktree, live];
  return [...new Set(folders.filter((folder) => typeof folder === 'string'))];
}

/**
 * Prints, for each list of locations read from stdin, the index of the first
 * that exists (-1 for none), as JSON. Run in a CHILD process (see
 * localFile.ts): a stat can block forever (a protected macOS folder, a dead
 * network volume), and the child is killed at the timeout where a blocked
 * stat here would hold one of the few file-system threads for good.
 */
const EXISTS_SCRIPT = `
const fs = require('fs');
let input = '';
process.stdin.on('data', (chunk) => (input += chunk));
process.stdin.on('end', () => {
  const found = JSON.parse(input).map((locations) =>
    locations.findIndex((location) => {
      try {
        fs.statSync(location);
        return true;
      } catch {
        return false;
      }
    }),
  );
  process.stdout.write(JSON.stringify(found));
});
`;

/**
 * For each of `texts`, the file or folder it names on this disk (absolute),
 * or null: not there, or the disk did not answer in time.
 */
export async function existingPaths(
  texts: readonly string[],
  bases: readonly string[],
  home?: string,
): Promise<Array<string | null>> {
  const locations = texts.map((text) => pathLocations(text, bases, home));
  if (locations.every((list) => list.length === 0)) return texts.map(() => null);
  const output = await new Promise<string>((resolve) => {
    const child = execFile(
      process.execPath,
      ['-e', EXISTS_SCRIPT],
      { timeout: PATH_EXISTS_TIMEOUT_MS, killSignal: 'SIGKILL', windowsHide: true },
      (err, stdout) => resolve(err ? '' : stdout),
    );
    child.stdin?.on('error', () => {
      // The child died before reading: the callback above reports it.
    });
    child.stdin?.end(JSON.stringify(locations));
  });
  let found: unknown;
  try {
    found = JSON.parse(output);
  } catch {
    return texts.map(() => null);
  }
  if (!Array.isArray(found)) return texts.map(() => null);
  return locations.map((list, i) => {
    const index: unknown = (found as unknown[])[i];
    return typeof index === 'number' ? (list[index] ?? null) : null;
  });
}

/** The file or folder `text` names on this disk (absolute), or null. */
export async function existingPath(
  text: string,
  bases: readonly string[],
  home?: string,
): Promise<string | null> {
  return (await existingPaths([text], bases, home))[0];
}

/**
 * The command that shows `target` (absolute, existing) selected in its folder.
 * Linux has no common "select this file", so its folder is opened instead,
 * never the target itself: `xdg-open` on a file would open it. Explorer reads
 * its own command line, where the path must be quoted after the comma (a
 * space or a comma in it otherwise cuts it short), hence `verbatim`; a Windows
 * path cannot hold a quote.
 */
export function revealCommand(target: string, platform: NodeJS.Platform): RevealCommand {
  if (platform === 'darwin') return { file: 'open', args: ['-R', target] };
  if (platform === 'win32') {
    return { file: 'explorer.exe', args: [`/select,"${target}"`], verbatim: true };
  }
  return { file: 'xdg-open', args: [path.dirname(target)] };
}

/**
 * Show `target` in the host's file manager. Resolves true once the command
 * started (Explorer exits non-zero on success, so the exit says nothing),
 * false when it could not be run.
 */
export function revealInFileManager(
  target: string,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  const { file, args, verbatim } = revealCommand(target, platform);
  return new Promise((resolve) => {
    try {
      const child = spawn(file, args, {
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: verbatim === true,
      });
      child.once('spawn', () => resolve(true));
      child.once('error', (err) => {
        console.warn(`[Pixel Agents] Could not show a path in the file manager (${file}):`, err);
        resolve(false);
      });
      child.unref();
    } catch (err) {
      console.warn(`[Pixel Agents] Could not show a path in the file manager (${file}):`, err);
      resolve(false);
    }
  });
}

/**
 * The folder process `pid` is in right now, or null where it can't be told:
 * a shell's user has `cd`ed since it started, and what its commands print is
 * relative to where it is now.
 */
export async function processCwd(
  pid: number | null,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  if (pid === null || !Number.isInteger(pid) || pid <= 0) return null;
  if (platform === 'linux') {
    try {
      return await fs.promises.readlink(`/proc/${String(pid)}/cwd`);
    } catch {
      return null;
    }
  }
  if (platform !== 'darwin') return null;
  return new Promise((resolve) => {
    // -Fn: one field per line, the name (here the folder) on the line starting "n".
    execFile(
      '/usr/sbin/lsof',
      ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'],
      { timeout: PROCESS_CWD_LOOKUP_TIMEOUT_MS },
      (err, stdout) => {
        if (err) return resolve(null);
        const line = stdout.split('\n').find((l) => l.startsWith('n'));
        resolve(line && line.length > 1 ? line.slice(1) : null);
      },
    );
  });
}
