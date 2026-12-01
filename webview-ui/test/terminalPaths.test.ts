/**
 * Paths printed in the terminal: which runs of a line are asked about, where
 * they sit on screen, and how long the server's answer is kept.
 *
 * WHY THIS IS A UNIT TEST, given "E2E over webview unit tests" (CLAUDE.md):
 * what counts as a path candidate is a table of printed shapes (Claude Code's
 * tool lines, compiler positions, prose), far more directly stated as text in,
 * candidates out than as one hover per shape in a browser. That a real path
 * becomes a link and opens the file manager is e2e (standalone/terminal.spec.ts).
 */

import type { ILink } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';

import { TERMINAL_PATHS_PER_REQUEST_MAX } from '../../core/src/constants.js';
import { TERMINAL_PATH_CHECK_TTL_MS } from '../src/constants.js';
import { terminalPathLinkProvider } from '../src/terminal/pathLinks.js';
import type { TerminalBufferLike } from '../src/terminal/terminalLinks.js';
import {
  existingPathsOf,
  fileManagerName,
  pathCandidates,
  PathChecks,
  pathsOnLine,
  terminalPathRevealUrl,
  terminalPathsUrl,
} from '../src/terminal/terminalPaths.js';

const pathsIn = (text: string) => pathCandidates(text).map((c) => c.path);

describe('pathCandidates', () => {
  it('takes absolute, home and relative paths out of a line of prose', () => {
    expect(pathsIn('wrote /tmp/out.txt and ~/notes/a.md, see ./src/a.ts or docs/design')).toEqual([
      '/tmp/out.txt',
      '~/notes/a.md',
      './src/a.ts',
      'docs/design',
    ]);
  });

  it('says where each one sits in the line', () => {
    const text = 'see src/a.ts now';
    expect(pathCandidates(text)).toEqual([{ path: 'src/a.ts', from: 4, to: 11 }]);
  });

  it("reads the shapes Claude Code's tool lines and compilers print", () => {
    expect(pathsIn('⏺ Read(server/src/agentRuntime.ts)')).toEqual(['server/src/agentRuntime.ts']);
    expect(pathsIn('⏺ Update(webview-ui/src/App.tsx)')).toEqual(['webview-ui/src/App.tsx']);
    expect(pathsIn('src/a.ts:12:3 - error TS2322')).toEqual(['src/a.ts']);
    expect(pathsIn('src/a.ts:12: const x = 1;')).toEqual(['src/a.ts']);
    expect(pathsIn('at run (/work/app/main.js:5:10)')).toEqual(['/work/app/main.js']);
    expect(pathsIn('--config=conf/dev.json')).toEqual(['conf/dev.json']);
    expect(pathsIn('`src/a.ts`, "src/b.ts" and \'src/c.ts\'')).toEqual([
      'src/a.ts',
      'src/b.ts',
      'src/c.ts',
    ]);
  });

  it('drops the @ of a mention and the punctuation ending a sentence', () => {
    const text = 'Look at @src/a.ts.';
    expect(pathCandidates(text)).toEqual([{ path: 'src/a.ts', from: 9, to: 16 }]);
    expect(pathsIn('Is it in docs/design/?')).toEqual(['docs/design/']);
  });

  it('takes Windows paths with either separator', () => {
    expect(pathsIn('saved C:\\Users\\me\\a.txt and src\\b.ts')).toEqual([
      'C:\\Users\\me\\a.txt',
      'src\\b.ts',
    ]);
  });

  it('leaves URLs to the URL links, and text with no folder separator alone', () => {
    expect(pathsIn('see https://example.com/a/b and file:///etc/passwd')).toEqual([]);
    expect(pathsIn('README.md package.json v1.7 12:30')).toEqual([]);
    expect(pathsIn('/ ./ ../.. ~/ //')).toEqual([]);
  });

  it('lets look-alikes through for the server to refuse', () => {
    expect(pathsIn('read and/or write, 24/7')).toEqual(['and/or', '24/7']);
  });

  it("takes network shapes too: refusing those is the host's (it never looks at them)", () => {
    expect(pathsIn('\\\\evil.example\\share\\x //evil.example/share/x')).toEqual([
      '\\\\evil.example\\share\\x',
      '//evil.example/share/x',
    ]);
  });
});

/** A fake xterm buffer: one string per row, each char one cell, every row
 *  padded with blank cells to `width` as xterm's rows are. */
function bufferOf(rows: Array<{ text: string; wrapped?: boolean }>, width = 0): TerminalBufferLike {
  return {
    getLine: (y) => {
      const row = rows[y];
      if (!row) return undefined;
      const cells = [...row.text];
      while (cells.length < width) cells.push('');
      return {
        isWrapped: row.wrapped ?? false,
        length: cells.length,
        getCell: (x) =>
          cells[x] === undefined ? undefined : { getChars: () => cells[x], getWidth: () => 1 },
      };
    },
  };
}

describe('pathsOnLine', () => {
  it('gives each candidate the cells it starts and ends on', () => {
    const buffer = bufferOf([{ text: 'see src/a.ts now' }]);
    expect(pathsOnLine(buffer, 0, 80)).toEqual([
      { path: 'src/a.ts', start: { row: 0, col: 4 }, end: { row: 0, col: 11 } },
    ]);
  });

  it('joins a path the terminal wrapped, from either of its rows', () => {
    const buffer = bufferOf([
      { text: 'open /work/project/sr' },
      { text: 'c/deep/a.ts please', wrapped: true },
    ]);
    const whole = {
      path: '/work/project/src/deep/a.ts',
      start: { row: 0, col: 5 },
      end: { row: 1, col: 10 },
    };
    expect(pathsOnLine(buffer, 0, 21)).toEqual([whole]);
    expect(pathsOnLine(buffer, 1, 21)).toEqual([whole]);
  });

  it('joins a path Claude Code broke at the last column and indented', () => {
    const cols = 30;
    const head = `/work/${'a'.repeat(cols - '/work/'.length)}`;
    const buffer = bufferOf([{ text: head }, { text: '     tail/of/it.ts' }], cols);
    expect(pathsOnLine(buffer, 0, cols).map((p) => p.path)).toEqual([`${head}tail/of/it.ts`]);
  });
});

describe('PathChecks', () => {
  function checksOver(onDisk: string[]) {
    const asked: string[][] = [];
    let now = 1_000;
    let reachable = true;
    const checks = new PathChecks(
      (paths) => {
        asked.push(paths);
        return Promise.resolve(reachable ? paths.filter((p) => onDisk.includes(p)) : null);
      },
      () => now,
    );
    return {
      checks,
      asked,
      onDisk,
      later: (ms: number) => (now += ms),
      unreachable: () => (reachable = false),
      reachable: () => (reachable = true),
    };
  }

  it('answers the ones that exist, asking once per text', async () => {
    const t = checksOver(['src/a.ts']);
    expect(await t.checks.existing(['src/a.ts', 'and/or', 'src/a.ts'])).toEqual(
      new Set(['src/a.ts']),
    );
    expect(t.asked).toEqual([['src/a.ts', 'and/or']]);
  });

  it('keeps an answer for a moment, so crossing the rows of a line asks once', async () => {
    const t = checksOver(['src/a.ts']);
    await t.checks.existing(['src/a.ts', 'and/or']);
    await t.checks.existing(['src/a.ts', 'src/b.ts']);
    expect(t.asked).toEqual([['src/a.ts', 'and/or'], ['src/b.ts']]);
  });

  it('asks again once the answer is old: a file written since becomes a link', async () => {
    const t = checksOver([]);
    expect(await t.checks.existing(['src/new.ts'])).toEqual(new Set());
    t.onDisk.push('src/new.ts');
    t.later(TERMINAL_PATH_CHECK_TTL_MS);
    expect(await t.checks.existing(['src/new.ts'])).toEqual(new Set(['src/new.ts']));
  });

  it('asks once for a text two hovers want before the first answer is in', async () => {
    const t = checksOver(['src/a.ts']);
    const [first, second] = await Promise.all([
      t.checks.existing(['src/a.ts']),
      t.checks.existing(['src/a.ts', 'src/b.ts']),
    ]);
    expect(first).toEqual(new Set(['src/a.ts']));
    expect(second).toEqual(new Set(['src/a.ts']));
    expect(t.asked).toEqual([['src/a.ts'], ['src/b.ts']]);
  });

  it('asks about no more texts at once than a request may carry; the rest on the next hover', async () => {
    const many = Array.from({ length: TERMINAL_PATHS_PER_REQUEST_MAX + 2 }, (_, i) => `d/f${i}`);
    const t = checksOver(many);
    expect((await t.checks.existing(many)).size).toBe(TERMINAL_PATHS_PER_REQUEST_MAX);
    expect((await t.checks.existing(many)).size).toBe(many.length);
    expect(t.asked.map((paths) => paths.length)).toEqual([TERMINAL_PATHS_PER_REQUEST_MAX, 2]);
  });

  it('keeps nothing when the server could not be asked', async () => {
    const t = checksOver(['src/a.ts']);
    t.unreachable();
    expect(await t.checks.existing(['src/a.ts'])).toEqual(new Set());
    t.reachable();
    expect(await t.checks.existing(['src/a.ts'])).toEqual(new Set(['src/a.ts']));
  });
});

describe('terminalPathLinkProvider', () => {
  /** A provider over `rows`, whose host answers each question when told to. */
  function providerOver(rows: string[], onDisk: string[]) {
    const pending: Array<() => void> = [];
    const revealed: string[] = [];
    const titles: Array<string | null> = [];
    const provider = terminalPathLinkProvider(
      {
        cols: 80,
        buffer: { active: bufferOf(rows.map((text) => ({ text }))) },
        element: {
          setAttribute: (_name, value) => titles.push(value),
          removeAttribute: () => titles.push(null),
        },
      },
      {
        existing: (paths) =>
          new Promise((resolve) =>
            pending.push(() => resolve(paths.filter((p) => onDisk.includes(p)))),
          ),
        reveal: (path) => revealed.push(path),
      },
      'MacIntel',
    );
    /** Hover 1-based row `y`; resolves with what xterm is handed, if anything. */
    const hover = (y: number) => {
      const handed: Array<ILink[] | undefined> = [];
      provider.provideLinks(y, (links) => handed.push(links));
      return handed;
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    return { hover, pending, revealed, titles, settle };
  }

  it("links the paths of the hovered row that the host says exist, in xterm's 1-based cells", async () => {
    const t = providerOver(['see src/a.ts and src/gone.ts'], ['src/a.ts']);
    const handed = t.hover(1);
    expect(handed).toEqual([]);
    t.pending.shift()?.();
    await t.settle();
    expect(handed).toHaveLength(1);
    const [link] = handed[0] ?? [];
    expect(link.text).toBe('src/a.ts');
    expect(link.range).toEqual({ start: { x: 5, y: 1 }, end: { x: 12, y: 1 } });
    link.activate({} as MouseEvent, link.text);
    expect(t.revealed).toEqual(['src/a.ts']);
    link.hover?.({} as MouseEvent, link.text);
    link.leave?.({} as MouseEvent, link.text);
    expect(t.titles).toEqual(['Show in Finder', null]);
  });

  it('answers at once, with nothing, for a row with no path on it', () => {
    const t = providerOver(['plain words'], []);
    expect(t.hover(1)).toEqual([undefined]);
    expect(t.pending).toEqual([]);
  });

  it("hands over no links when none of the row's paths exist", async () => {
    const t = providerOver(['read and/or write'], []);
    const handed = t.hover(1);
    t.pending.shift()?.();
    await t.settle();
    expect(handed).toEqual([undefined]);
  });

  it('drops an answer that arrives after the pointer moved to another row', async () => {
    const t = providerOver(['old src/a.ts', 'new src/b.ts'], ['src/a.ts', 'src/b.ts']);
    const first = t.hover(1);
    const second = t.hover(2);
    // The second row's answer comes first, then the first row's, late.
    t.pending[1]();
    await t.settle();
    t.pending[0]();
    await t.settle();
    expect(second.map((links) => links?.map((l) => l.text))).toEqual([['src/b.ts']]);
    expect(first).toEqual([]);
  });
});

describe('the path routes, as the office calls them', () => {
  it('carries the token the way the terminal socket does', () => {
    expect(terminalPathsUrl(3, 'a b')).toBe('/api/terminal/3/paths?token=a+b');
    expect(terminalPathRevealUrl(3, 'a b')).toBe('/api/terminal/3/paths/reveal?token=a+b');
  });

  it('reads the texts that exist off an answer, and none off anything else', () => {
    expect(existingPathsOf({ existing: ['src/a.ts', 7] })).toEqual(['src/a.ts']);
    expect(existingPathsOf({ error: 'not on this machine' })).toEqual([]);
    expect(existingPathsOf(null)).toEqual([]);
  });

  it("names the host's file manager by the browser's platform", () => {
    expect(fileManagerName('MacIntel')).toBe('Finder');
    expect(fileManagerName('Win32')).toBe('File Explorer');
    expect(fileManagerName('Linux x86_64')).toBe('the file manager');
  });
});
