import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { saveUserDirectory } from '../src/directories.js';
import { standaloneDirectoryName } from '../src/standaloneDirectoryName.js';
import { removeTempDir } from './helpers/removeTempDir.js';

describe('standaloneDirectoryName', () => {
  let tempHome: string;
  let originalHome: string | undefined;
  let originalProfile: string | undefined;

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-label-'));
    originalHome = process.env.HOME;
    originalProfile = process.env.USERPROFILE;
    process.env.HOME = tempHome;
    process.env.USERPROFILE = tempHome;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    process.env.USERPROFILE = originalProfile;
    removeTempDir(tempHome);
  });

  function folder(...segments: string[]): string {
    const created = path.join(tempHome, ...segments);
    fs.mkdirSync(created, { recursive: true });
    return created;
  }

  /** A project dir holding one transcript started in `cwd`. */
  function projectDir(cwd: string): string {
    const dir = folder('projects', '-encoded-com');
    fs.writeFileSync(
      path.join(dir, 'session.jsonl'),
      `${JSON.stringify({ type: 'summary' })}\n${JSON.stringify({ type: 'user', cwd })}\n`,
    );
    return dir;
  }

  it('names a session after its whole start folder, not the last dash segment', () => {
    const cwd = folder('shop.example-site.com');
    expect(standaloneDirectoryName({ projectDir: projectDir(cwd) })).toBe('shop.example-site.com');
  });

  it('uses the name of the Directory holding the folder, the deepest one first', () => {
    const outer = folder('clients');
    const inner = folder('clients', 'acme');
    saveUserDirectory({ name: 'Clients', path: outer });
    saveUserDirectory({ name: 'Acme', path: inner });

    expect(standaloneDirectoryName({ cwd: folder('clients', 'acme', 'docs') })).toBe('Acme');
    expect(standaloneDirectoryName({ cwd: folder('clients', 'other') })).toBe('Clients');
  });

  it('does not take a sibling with the same prefix for a subfolder', () => {
    saveUserDirectory({ name: 'App', path: folder('app') });
    expect(standaloneDirectoryName({ cwd: folder('app-two') })).toBe('app-two');
  });

  it('keeps the start folder name when the hook cwd has moved into a subfolder', () => {
    const root = folder('project');
    const dir = projectDir(root);
    expect(standaloneDirectoryName({ cwd: folder('project', 'src'), projectDir: dir })).toBe(
      'project',
    );
  });

  it('names nothing when there is no folder to be found', () => {
    expect(standaloneDirectoryName({ projectDir: path.join(tempHome, 'missing') })).toBeUndefined();
    expect(standaloneDirectoryName({})).toBeUndefined();
  });
});
