/** What the PTY is asked to run: the command itself, except on Windows, where it is resolved here. */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, describe, expect, it } from 'vitest';

import { spawnTarget } from '../src/terminal/spawnTarget.js';
import { removeTempDir } from './helpers/removeTempDir.js';

describe('spawnTarget', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spawn-target-'));
  /** A folder holding the named files. */
  const folder = (name: string, files: string[]): string => {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });
    for (const file of files) fs.writeFileSync(path.join(dir, file), '');
    return dir;
  };
  // The native installer's folder, and npm's: a shell script, a batch file
  // and a PowerShell script per bin. Extensions in PATHEXT's own case, so the
  // lookup also matches where the test runs on a case-sensitive disk.
  const native = folder('native', ['claude.EXE']);
  const npm = folder('npm', ['claude', 'claude.CMD', 'claude.ps1']);
  const both = folder('both', ['tool.CMD', 'tool.EXE']);
  const shim = folder('project', [path.join('node_modules', '.bin', 'tool.CMD')]);
  const env = (...dirs: string[]) => ({
    Path: dirs.join(path.delimiter),
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    ComSpec: 'C:\\Windows\\System32\\cmd.exe',
  });
  afterAll(() => removeTempDir(root));

  it('leaves the command to the PTY everywhere but Windows', () => {
    expect(spawnTarget('claude', ['--version'], env(native), 'darwin')).toEqual({
      file: 'claude',
      args: ['--version'],
    });
  });

  it('runs a bare command by the full path of its executable', () => {
    expect(spawnTarget('claude', ['--version'], env('/nowhere', native), 'win32')).toEqual({
      file: path.join(native, 'claude.EXE'),
      args: ['--version'],
    });
  });

  it('reads PATH and PATHEXT whatever case their names are in, and falls back on the default extensions', () => {
    expect(spawnTarget('claude', [], { PATH: native }, 'win32').file).toBe(
      path.join(native, 'claude.EXE'),
    );
    expect(spawnTarget('claude', [], { path: native, PathExt: '.EXE' }, 'win32').file).toBe(
      path.join(native, 'claude.EXE'),
    );
  });

  it('never takes the extensionless file beside a batch file: the batch file goes to cmd.exe', () => {
    expect(spawnTarget('claude', ['--resume', 'abc'], env(npm), 'win32')).toEqual({
      file: 'C:\\Windows\\System32\\cmd.exe',
      args: `/d /s /c "${path.join(npm, 'claude.CMD')} ^"--resume^" ^"abc^""`,
    });
  });

  it('takes the first PATH folder that has it, and in one folder the first PATHEXT extension', () => {
    expect(spawnTarget('claude', [], env(npm, native), 'win32').file).toBe(
      'C:\\Windows\\System32\\cmd.exe',
    );
    expect(spawnTarget('claude', [], env(native, npm), 'win32').file).toBe(
      path.join(native, 'claude.EXE'),
    );
    expect(spawnTarget('tool', [], env(both), 'win32').file).toBe(path.join(both, 'tool.EXE'));
  });

  it('looks up a command that names its extension or its folder as it is', () => {
    expect(spawnTarget('claude.EXE', [], env(npm, native), 'win32').file).toBe(
      path.join(native, 'claude.EXE'),
    );
    const exe = path.join(native, 'claude.EXE');
    expect(spawnTarget(exe, ['-l'], env(), 'win32')).toEqual({ file: exe, args: ['-l'] });
    expect(spawnTarget(path.join(native, 'claude'), [], env(), 'win32').file).toBe(exe);
  });

  it('passes on a command it cannot find, for the PTY to report', () => {
    expect(spawnTarget('missing', ['-x'], env(native), 'win32')).toEqual({
      file: 'missing',
      args: ['-x'],
    });
  });

  it("escapes a batch file's arguments for cmd.exe: quotes, trailing backslashes and operators", () => {
    const line = (args: string[]) => spawnTarget('claude', args, env(npm), 'win32').args as string;
    const bat = path.join(npm, 'claude.CMD');
    expect(line(['a b'])).toBe(`/d /s /c "${bat} ^"a^ b^""`);
    expect(line(['say "hi"'])).toBe(`/d /s /c "${bat} ^"say^ \\^"hi\\^"^""`);
    expect(line(['C:\\dir\\'])).toBe(`/d /s /c "${bat} ^"C:\\dir\\\\^""`);
    expect(line(['a&b|c', '100%'])).toBe(`/d /s /c "${bat} ^"a^&b^|c^" ^"100^%^""`);
  });

  it('escapes twice for an npm bin shim, whose inner command line cmd parses again', () => {
    const bat = path.join(shim, 'node_modules', '.bin', 'tool.CMD');
    expect(spawnTarget(bat, ['a b'], env(), 'win32').args).toBe(`/d /s /c "${bat} ^^^"a^^^ b^^^""`);
  });
});
