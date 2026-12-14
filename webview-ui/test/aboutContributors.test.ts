/**
 * About's contributors come from the changelogs: everyone they credit, once
 * each, the author left out, the leads first.
 */

import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { changelogEntries, creditedContributors } from '../src/changelogData.js';

const person = (name: string) => ({
  name: `@${name}`,
  url: `https://github.com/${name}`,
  description: 'did things',
});
const link = (name: string) => ({ name: `@${name}`, url: `https://github.com/${name}` });

describe('creditedContributors', () => {
  it('lists the leads first, then the rest by the release that first credits them, oldest first', () => {
    const entries = [
      { version: '1.6', contributors: [person('newest'), person('NNTin'), person('pablodelucca')] },
      {
        version: '1.5',
        contributors: [person('middle'), person('florintimbuc'), person('oldest')],
      },
      { version: '1.2', contributors: [person('oldest'), person('NNTin')] },
    ];
    expect(creditedContributors(entries, [])).toEqual([
      link('florintimbuc'),
      link('NNTin'),
      link('oldest'),
      link('middle'),
      link('newest'),
    ]);
  });

  it("a release only the changelog file credits takes its place by version, after the same release's entries", () => {
    const entries = [
      { version: '1.5', contributors: [person('five')] },
      { version: '1.4', contributors: [person('four')] },
    ];
    const fileCredits = [
      { version: '1.4.1', names: ['@patch'] },
      { version: '1.4', names: ['@thanked', '@four'] },
      { version: '1.0.2', names: ['@first'] },
    ];
    expect(creditedContributors(entries, fileCredits).map((c) => c.name)).toEqual([
      '@first',
      '@four',
      '@thanked',
      '@patch',
      '@five',
    ]);
  });

  it('a lead no changelog credits is not invented', () => {
    expect(
      creditedContributors([{ version: '1.0', contributors: [person('someone')] }], []),
    ).toEqual([link('someone')]);
  });

  it("covers every person CHANGELOG.md and the in-app changelog credit but the author, once, with their own profile's link", () => {
    const file = fs.readFileSync(path.resolve(__dirname, '../../CHANGELOG.md'), 'utf8');
    const credited = new Set<string>();
    for (const [, handle, profile] of file.matchAll(
      /\[@([A-Za-z0-9-]+)\]\(https:\/\/github\.com\/([A-Za-z0-9-]+)\)/g,
    )) {
      expect(profile).toBe(handle);
      credited.add(`@${handle}`);
    }
    for (const entry of changelogEntries) {
      for (const c of entry.contributors) {
        expect(c.url).toBe(`https://github.com/${c.name.slice(1)}`);
        credited.add(c.name);
      }
    }
    credited.delete('@pablodelucca');
    expect(credited.size).toBeGreaterThan(30);

    const listed = creditedContributors();
    expect(new Set(listed.map((c) => c.name))).toEqual(credited);
    expect(listed).toHaveLength(credited.size);
    expect(listed.slice(0, 2).map((c) => c.name)).toEqual(['@florintimbuc', '@NNTin']);
    // The earliest credits come right after the leads.
    expect(listed.slice(2, 4).map((c) => c.name)).toEqual(['@johnnnzhub', '@pghoya2956']);
  });
});
