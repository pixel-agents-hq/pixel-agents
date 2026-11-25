/**
 * External assets through their seam: a composed standalone server (as cli.ts
 * composes it) driven over /ws by offices. What an office can observe: the
 * list of external assets (`externalAssetsLoaded`: each entry's path, kind,
 * origin, counts, loaded ids and problems) in the connect snapshot and after
 * every change, the office's art re-sent through the usual asset messages, and
 * what a read-only office is (not) told and (cannot) change.
 */

import * as fs from 'fs';
import * as path from 'path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { readConfig } from '../src/configPersistence.js';
import { type Json, useStandaloneOffice, waitFor } from './helpers/officeMcpHarness.js';

// ── A pack on disk ──────────────────────────────────────────

function png(width: number, height: number): Buffer {
  const image = new PNG({ width, height });
  image.data.fill(200);
  return PNG.sync.write(image);
}

/** One simple furniture folder: `<pack>/assets/furniture/<id>/{manifest.json,<id>.png}`. */
function writeFurniture(
  pack: string,
  id: string,
  opts: { manifest?: string; interactive?: unknown; pngSize?: [number, number] } = {},
): void {
  const dir = path.join(pack, 'assets', 'furniture', id);
  fs.mkdirSync(dir, { recursive: true });
  const manifest =
    opts.manifest ??
    JSON.stringify({
      id,
      name: id.toLowerCase(),
      category: 'decor',
      type: 'asset',
      width: 16,
      height: 16,
      footprintW: 1,
      footprintH: 1,
      ...(opts.interactive === undefined ? {} : { interactive: opts.interactive }),
    });
  fs.writeFileSync(path.join(dir, 'manifest.json'), manifest);
  const [w, h] = opts.pngSize ?? [16, 16];
  fs.writeFileSync(path.join(dir, `${id}.png`), png(w, h));
}

function writeCharacter(pack: string, index: number): void {
  const dir = path.join(pack, 'assets', 'characters');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `char_${index}.png`), png(128, 96));
}

function writePet(pack: string, id: string, name: string): void {
  const dir = path.join(pack, 'assets', 'pets', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, name }));
  fs.writeFileSync(path.join(dir, 'pet.png'), png(96, 96));
}

// ── Reading the wire ────────────────────────────────────────

function newest(received: Json[], type: string, from = 0): Json | undefined {
  return received
    .slice(from)
    .filter((m) => m.type === type)
    .pop();
}

/** The newest list of external assets sent after `from`, once one arrived. */
function assetList(received: Json[], from = 0): Promise<Json[]> {
  return waitFor(
    () => newest(received, 'externalAssetsLoaded', from)?.assets as Json[] | undefined,
    'the list of external assets',
  );
}

describe('external assets: the list, the loader’s report, and the art re-sent', () => {
  let legacy = '';
  const h = useStandaloneOffice({
    name: 'pxl-external-assets',
    externalAssets: true,
    prepare: ({ home, workspace }) => {
      // Saved before the update: a pack in the old list of asset directories.
      legacy = path.join(workspace, 'old-pack');
      writeFurniture(legacy, 'OLD_LAMP');
      fs.mkdirSync(path.join(home, '.pixel-agents'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.pixel-agents', 'config.json'),
        JSON.stringify({ externalAssetDirectories: [legacy] }),
      );
    },
  });

  it('lists directories saved before the update as linked packs, loaded at startup', async () => {
    const [entry] = await assetList(h.received);
    expect(entry).toMatchObject({
      kind: 'pack',
      origin: 'linked',
      path: legacy,
      counts: { furniture: 1, characters: 0, pets: 0 },
      loaded: { furniture: ['OLD_LAMP'], characters: [], pets: [] },
      problems: [],
    });
    expect(typeof entry.id).toBe('string');
    const furniture = newest(h.received, 'furnitureAssetsLoaded')!;
    expect((furniture.catalog as Json[]).some((a) => a.id === 'OLD_LAMP')).toBe(true);
    // The settings snapshot no longer carries the old list.
    expect(newest(h.received, 'settingsLoaded')).not.toHaveProperty('externalAssetDirectories');
  });

  it('adds a pack: its entry and counts, and its art in every office at once', async () => {
    const other = await h.connectOffice();
    const pack = path.join(h.workspace, 'my-pack');
    writeFurniture(pack, 'MY_PLANT');
    writeFurniture(pack, 'MY_CLOCK');
    writeCharacter(pack, 0);
    writePet(pack, 'my-cat', 'Whiskers');

    const before = h.received.length;
    const otherBefore = other.received.length;
    h.send({ type: 'addLinkedAsset', path: pack });

    const list = await assetList(h.received, before);
    const added = list.find((a) => a.path === pack)!;
    expect(added).toMatchObject({
      kind: 'pack',
      origin: 'linked',
      counts: { furniture: 2, characters: 1, pets: 1 },
      problems: [],
    });
    expect([...(added.loaded.furniture as string[])].sort()).toEqual(['MY_CLOCK', 'MY_PLANT']);

    // The art, through the existing asset messages, in both offices.
    for (const [received, from] of [
      [h.received, before],
      [other.received, otherBefore],
    ] as const) {
      await assetList(received, from);
      const furniture = await waitFor(
        () => newest(received, 'furnitureAssetsLoaded', from),
        'the furniture re-sent',
      );
      const ids = (furniture.catalog as Json[]).map((a) => a.id);
      expect(ids).toEqual(expect.arrayContaining(['MY_PLANT', 'MY_CLOCK', 'OLD_LAMP']));
      const characters = newest(received, 'characterSpritesLoaded', from)!;
      expect(characters.characters as unknown[]).toHaveLength(1);
      const pets = newest(received, 'petSpritesLoaded', from)!;
      expect(pets.petNames as string[]).toContain('Whiskers');
      // The loaded ids point into what the office was sent.
      expect((pets.petNames as string[])[added.loaded.pets[0] as number]).toBe('Whiskers');
      expect(added.loaded.characters).toEqual([0]);
    }

    // Stored as one list of external assets, the old key gone.
    const saved = JSON.parse(
      fs.readFileSync(path.join(h.home, '.pixel-agents', 'config.json'), 'utf8'),
    ) as Json;
    expect(saved).not.toHaveProperty('externalAssetDirectories');
    expect((saved.externalAssets as Json[]).map((a) => [a.kind, a.origin, a.path])).toEqual([
      ['pack', 'linked', legacy],
      ['pack', 'linked', pack],
    ]);
  });

  it('reports every problem in a pack while the rest of it loads', async () => {
    const pack = path.join(h.workspace, 'broken-pack');
    writeFurniture(pack, 'GOOD_CHAIR');
    writeFurniture(pack, 'BAD_JSON', { manifest: '{ not json' });
    writeFurniture(pack, 'ODD_BED', { interactive: { agentUse: 'bed' } });
    writeFurniture(pack, 'TINY_RUG', { pngSize: [8, 8] });

    const before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: pack });
    const entry = (await assetList(h.received, before)).find((a) => a.path === pack)!;

    // The good chair, the bed (as plain furniture) and the rug (read as it is) load.
    expect(entry.counts).toEqual({ furniture: 3, characters: 0, pets: 0 });
    const problems = entry.problems as string[];
    expect(problems.some((p) => p.includes('BAD_JSON'))).toBe(true);
    expect(problems.some((p) => /ODD_BED.*interactive block dropped/.test(p))).toBe(true);
    expect(problems.some((p) => /TINY_RUG.*8×8/.test(p))).toBe(true);
    expect(problems.some((p) => p.includes('GOOD_CHAIR'))).toBe(false);
  });

  it('says why an entry loaded nothing: a folder not found, a folder with nothing it knows', async () => {
    const missing = path.join(h.workspace, 'no-such-pack');
    const empty = path.join(h.workspace, 'empty-pack');
    fs.mkdirSync(path.join(empty, 'docs'), { recursive: true });

    let before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: missing });
    const notFound = (await assetList(h.received, before)).find((a) => a.path === missing)!;
    expect(notFound.counts).toEqual({ furniture: 0, characters: 0, pets: 0 });
    expect(notFound.problems).toEqual([expect.stringMatching(/not found/i)]);

    before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: empty });
    const nothing = (await assetList(h.received, before)).find((a) => a.path === empty)!;
    expect(nothing.problems).toEqual([expect.stringMatching(/nothing recognised/i)]);
  });

  it('reloads one entry, or all, after its files change', async () => {
    const pack = path.join(h.workspace, 'growing-pack');
    writeFurniture(pack, 'FIRST_BOX');
    let before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: pack });
    const entry = (await assetList(h.received, before)).find((a) => a.path === pack)!;
    expect(entry.counts.furniture).toBe(1);

    writeFurniture(pack, 'SECOND_BOX');
    before = h.received.length;
    h.send({ type: 'reloadExternalAssets', id: entry.id });
    const reloaded = (await assetList(h.received, before)).find((a) => a.id === entry.id)!;
    expect(reloaded.counts.furniture).toBe(2);
    const furniture = await waitFor(
      () => newest(h.received, 'furnitureAssetsLoaded', before),
      'the furniture re-sent',
    );
    expect((furniture.catalog as Json[]).some((a) => a.id === 'SECOND_BOX')).toBe(true);

    writeCharacter(pack, 0);
    writeCharacter(legacy, 0);
    before = h.received.length;
    h.send({ type: 'reloadExternalAssets' });
    const all = await assetList(h.received, before);
    expect(all.map((a) => a.counts.characters)).toEqual([1, 1]);
    // Characters are numbered as the office receives them: the packs in list order.
    expect(all.map((a) => a.loaded.characters)).toEqual([[0], [1]]);
  });

  it('removes a linked asset: the entry is forgotten, its files stay, its art leaves', async () => {
    const [entry] = await assetList(h.received);
    const before = h.received.length;
    h.send({ type: 'removeExternalAsset', id: entry.id });

    expect(await assetList(h.received, before)).toEqual([]);
    expect(
      fs.existsSync(path.join(legacy, 'assets', 'furniture', 'OLD_LAMP', 'manifest.json')),
    ).toBe(true);
    const furniture = await waitFor(
      () => newest(h.received, 'furnitureAssetsLoaded', before),
      'the furniture re-sent',
    );
    expect((furniture.catalog as Json[]).some((a) => a.id === 'OLD_LAMP')).toBe(false);
    expect(readConfig().externalAssets).toEqual([]);
  });

  it('tells a read-only office nothing and lets it change nothing', async () => {
    const viewer = await h.connectOffice({ privileged: false });
    expect(newest(viewer.received, 'externalAssetsLoaded')).toBeUndefined();

    const pack = path.join(h.workspace, 'viewer-pack');
    writeFurniture(pack, 'VIEWER_SIGN');
    const [entry] = await assetList(h.received);
    h.send({ type: 'addLinkedAsset', path: pack }, viewer.socket);
    h.send({ type: 'removeExternalAsset', id: entry.id }, viewer.socket);
    h.send({ type: 'reloadExternalAssets' }, viewer.socket);
    await new Promise((r) => setTimeout(r, 300));
    expect(readConfig().externalAssets.map((a) => a.path)).toEqual([legacy]);

    // A change made by the operator reaches the viewer as art, never as the list.
    const before = viewer.received.length;
    h.send({ type: 'addLinkedAsset', path: pack });
    await waitFor(
      () => newest(viewer.received, 'furnitureAssetsLoaded', before),
      'the art in the viewer',
    );
    expect(newest(viewer.received, 'externalAssetsLoaded')).toBeUndefined();
  });
});
