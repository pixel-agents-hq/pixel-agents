/**
 * What a terminal's command is, as the PTY must be asked for it.
 *
 * Everywhere but Windows that is the command itself: the PTY finds it on PATH
 * like a shell. On Windows the PTY library looks for a file named EXACTLY as
 * given, with no PATHEXT lookup, so a bare `claude` never matched
 * `claude.exe` (every launch failed with "File not found") and, on an npm
 * install, matched the extensionless shell script npm puts beside
 * `claude.cmd`, which Windows cannot run. So there the command is resolved
 * here, the way cmd.exe would: each PATH folder in turn, each PATHEXT
 * extension in turn. An executable is run by its full path. A batch file
 * (npm's `claude.cmd`) is no program: it is handed to cmd.exe, its command
 * line escaped for cmd's own parsing.
 *
 * A command that resolves to nothing is passed on as it was, so the PTY's own
 * error is the one reported.
 */

import * as fs from 'fs';
import * as path from 'path';

/** The file and arguments for the PTY's spawn. `args` as one string is a
 *  ready-made command line, which the PTY library takes verbatim on Windows. */
export interface SpawnTarget {
  file: string;
  args: string[] | string;
}

/** Windows' own default when PATHEXT is unset. */
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';
const BATCH_FILE = /\.(cmd|bat)$/i;
/** A batch file npm generated for a package's bin: it hands its arguments to
 *  a second command line, so they are parsed by cmd twice. */
const NPM_BIN_SHIM = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i;
/** Every character cmd.exe gives a meaning to. */
const CMD_META_CHARS = /([()\][%!^"`<>&|;, *?])/g;

export function spawnTarget(
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
  platform: NodeJS.Platform = process.platform,
): SpawnTarget {
  if (platform !== 'win32') return { file: command, args: [...args] };
  const file = windowsExecutable(command, env);
  if (file === null) return { file: command, args: [...args] };
  if (!BATCH_FILE.test(file)) return { file, args: [...args] };
  return {
    file: envValue(env, 'ComSpec') ?? 'cmd.exe',
    args: batchCommandLine(file, args),
  };
}

/** A Windows environment's value, whatever case its name was written in
 *  (`Path`, `PATH`): the OS ignores it, a plain object does not. */
function envValue(env: Readonly<Record<string, string>>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === wanted && value) return value;
  }
  return undefined;
}

/**
 * The file `command` names on Windows, or null when nothing matches. A name
 * that already ends in a PATHEXT extension is looked up as it is; any other
 * gets each extension in turn, never none (an extensionless file is not what
 * a shell would run). A command with a folder in it is looked up there, a
 * bare one in each PATH folder.
 */
function windowsExecutable(command: string, env: Readonly<Record<string, string>>): string | null {
  const extensions = (envValue(env, 'PATHEXT') ?? DEFAULT_PATHEXT).split(';').filter(Boolean);
  const lower = command.toLowerCase();
  const names = extensions.some((ext) => lower.endsWith(ext.toLowerCase()))
    ? [command]
    : extensions.map((ext) => command + ext);
  const folders = /[\\/]/.test(command)
    ? [null]
    : (envValue(env, 'PATH') ?? '').split(path.delimiter).filter(Boolean);
  for (const folder of folders) {
    for (const name of names) {
      const file = folder === null ? name : path.join(folder, name);
      if (isFile(file)) return file;
    }
  }
  return null;
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * cmd.exe's arguments to run a batch file with `args`, as one command line
 * (the rules cross-spawn settled on): each argument quoted for the program
 * that finally reads it, then every character cmd gives a meaning to
 * caret-escaped, the quotes included, so cmd sees no quoted span and no
 * operator of its own. Twice for an npm bin shim, whose inner command line
 * cmd parses again.
 */
function batchCommandLine(file: string, args: readonly string[]): string {
  const twice = NPM_BIN_SHIM.test(file);
  const escaped = [file.replace(CMD_META_CHARS, '^$1'), ...args.map((arg) => cmdArg(arg, twice))];
  return `/d /s /c "${escaped.join(' ')}"`;
}

function cmdArg(arg: string, twice: boolean): string {
  // Backslashes before a quote are doubled and the quote escaped; so are the
  // ones ending the argument, which would otherwise escape its closing quote.
  let out = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1');
  out = `"${out}"`.replace(CMD_META_CHARS, '^$1');
  return twice ? out.replace(CMD_META_CHARS, '^$1') : out;
}
