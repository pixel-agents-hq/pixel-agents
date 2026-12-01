/**
 * Paths printed in a terminal: which the server says exist, and the route
 * that shows one in the host's file manager. The routes read this machine's
 * disk and open a window on it, so they are as closed as the terminal socket
 * and answer only a browser on this machine.
 */
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  TERMINAL_PATH_MAX_LENGTH,
  TERMINAL_PATHS_PER_REQUEST_MAX,
} from '../../core/src/constants.js';
import {
  existingPath,
  existingPaths,
  isRelativePath,
  pathLocations,
  printingFolders,
  processCwd,
  revealCommand,
} from '../src/terminal/terminalPaths.js';
import { registerTerminalRoutes } from '../src/terminal/terminalRoutes.js';
import type { TerminalSessions } from '../src/terminal/terminalSessions.js';
import { removeTempDir } from './helpers/removeTempDir.js';

const TOKEN = 'test-token';

describe('where a printed path may be', () => {
  const home = path.resolve('/home/me');
  const project = path.resolve('/work/project');
  const worktree = path.resolve('/work/project/.claude/worktrees/x');

  it('takes an absolute path as it is', () => {
    const absolute = path.resolve('/etc/hosts');
    expect(pathLocations(absolute, [project], home)).toEqual([absolute]);
  });

  it('looks for a ~ path under the home folder', () => {
    expect(pathLocations('~/notes/a.md', [project], home)).toEqual([
      path.join(home, 'notes', 'a.md'),
    ]);
    expect(pathLocations('~', [project], home)).toEqual([home]);
  });

  it('looks for a relative path under each folder the terminal may print from, in order', () => {
    expect(pathLocations('src/a.ts', [worktree, project, worktree], home)).toEqual([
      path.join(worktree, 'src', 'a.ts'),
      path.join(project, 'src', 'a.ts'),
    ]);
    expect(pathLocations('../other/a.ts', [project], home)).toEqual([
      path.resolve('/work/other/a.ts'),
    ]);
  });

  it('never looks at a path that would reach out to another machine', () => {
    // Windows: a UNC or device path, however its slashes lean.
    const windows = (text: string) => pathLocations(text, ['C:\\work'], 'C:\\Users\\me', 'win32');
    expect(windows('\\\\evil.example\\share\\x')).toEqual([]);
    expect(windows('//evil.example/share/x')).toEqual([]);
    expect(windows('\\\\?\\C:\\work\\a.txt')).toEqual([]);
    expect(windows('\\\\.\\pipe\\x')).toEqual([]);
    expect(windows('C:\\work\\a.txt')).toEqual(['C:\\work\\a.txt']);
    expect(windows('src\\a.ts')).toEqual(['C:\\work\\src\\a.ts']);
    // Elsewhere: the automounter's folder of hosts.
    const posix = (text: string) => pathLocations(text, ['/work'], '/home/me', 'darwin');
    expect(posix('/net/evil.example/share/x')).toEqual([]);
    expect(posix('/net')).toEqual([]);
    expect(posix('../net/evil.example/x')).toEqual([]);
    expect(posix('//evil.example/share/x')).toEqual(['/evil.example/share/x']);
    expect(posix('/network/a')).toEqual(['/network/a']);
  });

  it('knows a relative path from one that needs no folder', () => {
    expect(isRelativePath('src/a.ts', 'darwin')).toBe(true);
    expect(isRelativePath('./a.ts', 'darwin')).toBe(true);
    expect(isRelativePath('/etc/hosts', 'darwin')).toBe(false);
    expect(isRelativePath('~/a.md', 'darwin')).toBe(false);
    expect(isRelativePath('C:\\work\\a.txt', 'win32')).toBe(false);
    expect(isRelativePath('src\\a.ts', 'win32')).toBe(true);
  });

  it('has nowhere to look for a relative path with no folder known, or for no text', () => {
    expect(pathLocations('src/a.ts', [], home)).toEqual([]);
    expect(pathLocations('src/a.ts', ['not-absolute'], home)).toEqual([]);
    expect(pathLocations('', [project], home)).toEqual([]);
    expect(pathLocations('src/a\0.ts', [project], home)).toEqual([]);
  });
});

describe('the folders a terminal prints from', () => {
  it("puts where a PC shell's user is now before where it started", () => {
    expect(printingFolders('/work/sub', { shellStartedIn: '/work' })).toEqual([
      '/work/sub',
      '/work',
    ]);
    expect(printingFolders(null, { shellStartedIn: '/work' })).toEqual(['/work']);
  });

  it("puts an agent's reported folder and its Worktree before where it was launched", () => {
    expect(
      printingFolders('/repo', {
        agentFolder: '/repo/.claude/worktrees/x/server',
        agentWorktree: '/repo/.claude/worktrees/x',
      }),
    ).toEqual(['/repo/.claude/worktrees/x/server', '/repo/.claude/worktrees/x', '/repo']);
  });

  it('has only the launch folder for an agent nothing has reported on, and none where the OS says none', () => {
    expect(printingFolders('/repo', {})).toEqual(['/repo']);
    expect(printingFolders('/repo', { agentFolder: '/repo' })).toEqual(['/repo']);
    expect(printingFolders(null, {})).toEqual([]);
  });
});

describe('the command that shows a path', () => {
  it('selects it in Finder on a Mac, never opening it', () => {
    expect(revealCommand('/Applications/Some.app', 'darwin')).toEqual({
      file: 'open',
      args: ['-R', '/Applications/Some.app'],
    });
  });

  it('selects it in Explorer on Windows, quoted as Explorer reads its own command line', () => {
    expect(revealCommand('C:\\my work\\a, b.txt', 'win32')).toEqual({
      file: 'explorer.exe',
      args: ['/select,"C:\\my work\\a, b.txt"'],
      verbatim: true,
    });
  });

  it('opens its folder elsewhere, never the file itself', () => {
    const target = path.join(path.sep, 'work', 'run.sh');
    expect(revealCommand(target, 'linux')).toEqual({
      file: 'xdg-open',
      args: [path.dirname(target)],
    });
  });
});

describe('the folder a process is in', () => {
  it('is unknown without a process', async () => {
    expect(await processCwd(null)).toBeNull();
    expect(await processCwd(0)).toBeNull();
    expect(await processCwd(process.pid, 'win32')).toBeNull();
  });

  it.runIf(process.platform === 'darwin' || process.platform === 'linux')(
    "is this process's own, asked of the OS",
    async () => {
      expect(fs.realpathSync((await processCwd(process.pid)) ?? '')).toBe(
        fs.realpathSync(process.cwd()),
      );
    },
  );
});

describe('terminal path routes', () => {
  let app: FastifyInstance;
  let dir: string;
  let project: string;
  let revealed: string[];
  let revealWorks: boolean;
  /** Each time the terminal's folders were asked for (with the live folder). */
  let asked: Array<string | null>;

  beforeEach(async () => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-paths-test-')));
    project = path.join(dir, 'project');
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(project, 'src', 'a.ts'), 'a');
    fs.writeFileSync(path.join(dir, 'outside.txt'), 'o');
    revealed = [];
    revealWorks = true;
    asked = [];
    app = Fastify();
    registerTerminalRoutes(app, {
      token: TOKEN,
      allowedHostnames: new Set(['127.0.0.1', 'localhost', 'office.example']),
      // Only agent 1 has a terminal; no process behind it to ask for a folder.
      ptyManager: {
        has: (id: number) => id === 1,
        get: () => ({ pid: null }),
      } as unknown as TerminalSessions,
      uploadDirectory: () => dir,
      workingDirectories: (agentId, live) => {
        asked.push(live);
        return agentId === 1 ? [project] : [];
      },
      revealPath: (target) => {
        revealed.push(target);
        return Promise.resolve(revealWorks);
      },
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    removeTempDir(dir);
  });

  const post = (
    route: '' | '/reveal',
    body: unknown,
    opts: { host?: string; token?: string; origin?: string; agentId?: number } = {},
  ) =>
    app.inject({
      method: 'POST',
      url: `/api/terminal/${String(opts.agentId ?? 1)}/paths${route}?token=${opts.token ?? TOKEN}`,
      headers: {
        host: opts.host ?? 'localhost:3100',
        'content-type': 'application/json',
        ...(opts.origin ? { origin: opts.origin } : {}),
      },
      payload: JSON.stringify(body),
    });

  it('answers the texts that name a file or folder on this disk, as they were sent', async () => {
    const outside = path.join(dir, 'outside.txt');
    const res = await post('', {
      paths: ['src/a.ts', 'src', 'src/missing.ts', outside, 'and/or', path.join(dir, 'nope')],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ existing: ['src/a.ts', 'src', outside] });
  });

  it("finds out the terminal's folders only for a path that needs them", async () => {
    await post('', { paths: [path.join(dir, 'outside.txt'), '~/x/y'] });
    expect(asked).toEqual([]);
    await post('', { paths: [path.join(dir, 'outside.txt'), 'src/a.ts'] });
    expect(asked).toEqual([null]);
  });

  it('shows an existing path in the file manager, by its place on the disk', async () => {
    expect((await post('/reveal', { path: 'src/a.ts' })).statusCode).toBe(204);
    expect(revealed).toEqual([path.join(project, 'src', 'a.ts')]);
  });

  it('shows nothing for a path that is not there', async () => {
    expect((await post('/reveal', { path: 'src/missing.ts' })).statusCode).toBe(404);
    expect((await post('/reveal', { path: '-R' })).statusCode).toBe(404);
    expect(revealed).toEqual([]);
  });

  it('says so when the file manager could not be asked', async () => {
    revealWorks = false;
    expect((await post('/reveal', { path: 'src/a.ts' })).statusCode).toBe(500);
  });

  it('answers only a browser on this machine: under a proxy name nothing is told or shown', async () => {
    const elsewhere = { host: 'office.example' };
    expect((await post('', { paths: ['src/a.ts'] }, elsewhere)).statusCode).toBe(404);
    expect((await post('/reveal', { path: 'src/a.ts' }, elsewhere)).statusCode).toBe(404);
    expect(revealed).toEqual([]);
  });

  it('refuses a wrong token, a foreign origin, an unlisted Host and an agent with no terminal', async () => {
    for (const route of ['', '/reveal'] as const) {
      const body = route === '' ? { paths: ['src/a.ts'] } : { path: 'src/a.ts' };
      expect((await post(route, body, { token: 'not-the-token' })).statusCode).toBe(401);
      expect((await post(route, body, { origin: 'http://evil.com' })).statusCode).toBe(403);
      expect((await post(route, body, { host: 'evil.com' })).statusCode).toBe(403);
      expect((await post(route, body, { agentId: 2 })).statusCode).toBe(404);
    }
    expect(revealed).toEqual([]);
  });

  it('refuses a body that is not a list of paths, too many of them, or one too long', async () => {
    const tooMany = Array.from({ length: TERMINAL_PATHS_PER_REQUEST_MAX + 1 }, () => 'src/a.ts');
    for (const paths of [undefined, 'src/a.ts', [1], [''], tooMany]) {
      expect((await post('', { paths })).statusCode).toBe(400);
    }
    const tooLong = 'a/'.repeat(TERMINAL_PATH_MAX_LENGTH);
    expect((await post('', { paths: [tooLong] })).statusCode).toBe(400);
    expect((await post('/reveal', { path: tooLong })).statusCode).toBe(400);
    expect((await post('/reveal', {})).statusCode).toBe(400);
    expect(revealed).toEqual([]);
  });
});

describe('a path that exists', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-paths-test-')));
    fs.mkdirSync(path.join(dir, 'second'));
    fs.writeFileSync(path.join(dir, 'second', 'only-here.txt'), 'x');
  });

  afterEach(() => removeTempDir(dir));

  it('is found under the first folder that holds it', async () => {
    const first = path.join(dir, 'first');
    const second = path.join(dir, 'second');
    expect(await existingPath('only-here.txt', [first, second])).toBe(
      path.join(second, 'only-here.txt'),
    );
    expect(await existingPath('nowhere.txt', [first, second])).toBeNull();
  });

  it('is answered for a whole line at once, each text by its own place', async () => {
    const second = path.join(dir, 'second');
    expect(await existingPaths(['only-here.txt', 'nowhere.txt', second, 'a\0b'], [second])).toEqual(
      [path.join(second, 'only-here.txt'), null, second, null],
    );
    expect(await existingPaths([], [second])).toEqual([]);
  });

  it('is found under the home folder for a ~ path', async () => {
    expect(await existingPath('~/second/only-here.txt', [], dir)).toBe(
      path.join(dir, 'second', 'only-here.txt'),
    );
  });
});
