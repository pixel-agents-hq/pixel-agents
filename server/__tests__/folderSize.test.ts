import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { folderSize } from '../src/worktreeInspect.js';
import { removeTempDir } from './helpers/removeTempDir.js';

/**
 * A Worktree's size, as the Worktrees list shows it: every byte under its
 * folder (symlinks not followed), walked many folders at once, and measured
 * once for every caller asking within WORKTREE_SIZE_CACHE_MS.
 */
describe('folderSize', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) removeTempDir(dir);
  });

  function tree(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-size-'));
    dirs.push(root);
    for (let i = 0; i < 40; i++) {
      const dir = path.join(root, `d${i % 5}`, `e${i % 3}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `f${i}`), 'x'.repeat(100 + i));
    }
    fs.symlinkSync('/', path.join(root, 'link')); // not followed
    return root;
  }

  /** The bytes a one-at-a-time walk counts: what the fast walk must equal. */
  function slowSize(dir: string): number {
    let total = 0;
    for (const name of fs.readdirSync(dir)) {
      const stat = fs.lstatSync(path.join(dir, name));
      total += stat.size;
      if (stat.isDirectory()) total += slowSize(path.join(dir, name));
    }
    return total;
  }

  it('counts every byte under the folder, without following symlinks', async () => {
    const root = tree();
    expect(await folderSize(root)).toBe(slowSize(root));
  });

  it('callers asking again soon share one measurement', async () => {
    const root = tree();
    const first = await folderSize(root);
    fs.writeFileSync(path.join(root, 'later'), 'y'.repeat(5000));
    expect(await folderSize(root)).toBe(first);
  });

  it('a folder that is gone measures 0', async () => {
    expect(await folderSize(path.join(os.tmpdir(), 'pxl-size-missing-folder'))).toBe(0);
  });
});
