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
import { removeInTempDir } from './helpers/removeTempDir.js';

// ── A pack on disk ──────────────────────────────────────────

function png(width: number, height: number, shade = 200): Buffer {
  const image = new PNG({ width, height });
  image.data.fill(shade);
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

/** One furniture on its own: `<folder>/{manifest.json,<id>.png}`, no pack around it. */
function writeOneFurniture(folder: string, id: string, name = id.toLowerCase()): void {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'manifest.json'),
    JSON.stringify({
      id,
      name,
      category: 'decor',
      type: 'asset',
      width: 16,
      height: 16,
      footprintW: 1,
      footprintH: 1,
    }),
  );
  fs.writeFileSync(path.join(folder, `${id}.png`), png(16, 16));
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

  it('keeps an entry whose files went away after it was added, saying why it loaded nothing', async () => {
    const gone = path.join(h.workspace, 'gone-pack');
    const emptied = path.join(h.workspace, 'emptied-pack');
    writeFurniture(gone, 'GONE_VASE');
    writeFurniture(emptied, 'EMPTIED_VASE');
    for (const pack of [gone, emptied]) {
      const before = h.received.length;
      h.send({ type: 'addLinkedAsset', path: pack });
      await waitFor(
        async () => (await assetList(h.received, before)).find((a) => a.path === pack),
        'the pack listed',
      );
    }

    removeInTempDir(gone);
    removeInTempDir(path.join(emptied, 'assets', 'furniture'));
    const before = h.received.length;
    h.send({ type: 'reloadExternalAssets' });
    const list = await assetList(h.received, before);
    const notFound = list.find((a) => a.path === gone)!;
    expect(notFound.counts).toEqual({ furniture: 0, characters: 0, pets: 0 });
    expect(notFound.problems).toEqual([expect.stringMatching(/not found/i)]);
    const nothing = list.find((a) => a.path === emptied)!;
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

describe('external assets: one furniture or one image, linked with no pack around it', () => {
  const h = useStandaloneOffice({ name: 'pxl-single-assets', externalAssets: true });

  /** The newest refusal sent after `from`, once one arrived. */
  function refusal(received: Json[], from: number): Promise<Json> {
    return waitFor(() => newest(received, 'externalAssetRejected', from), 'the refusal');
  }

  async function add(assetPath: string): Promise<Json> {
    const before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: assetPath });
    return waitFor(
      async () => (await assetList(h.received, before)).find((a) => a.path === assetPath),
      `${assetPath} listed`,
    );
  }

  it('links one furniture folder: listed as furniture, in the palette of every office', async () => {
    const other = await h.connectOffice();
    const folder = path.join(h.workspace, 'my-lamp');
    writeOneFurniture(folder, 'SOLO_LAMP', 'Solo Lamp');
    const otherBefore = other.received.length;

    const entry = await add(folder);
    expect(entry).toMatchObject({
      kind: 'furniture',
      origin: 'linked',
      counts: { furniture: 1, characters: 0, pets: 0 },
      loaded: { furniture: ['SOLO_LAMP'], characters: [], pets: [] },
      problems: [],
    });
    const furniture = await waitFor(
      () => newest(other.received, 'furnitureAssetsLoaded', otherBefore),
      'the furniture re-sent',
    );
    expect((furniture.catalog as Json[]).find((a) => a.id === 'SOLO_LAMP')).toMatchObject({
      name: 'Solo Lamp',
    });
    expect(readConfig().externalAssets.find((a) => a.path === folder)?.kind).toBe('furniture');
  });

  it('reports a single furniture’s problems as a pack’s', async () => {
    const folder = path.join(h.workspace, 'odd-bed');
    writeOneFurniture(folder, 'SOLO_BED');
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
    fs.writeFileSync(
      path.join(folder, 'manifest.json'),
      JSON.stringify({ ...manifest, interactive: { agentUse: 'bed' } }),
    );
    const entry = await add(folder);
    expect(entry.counts.furniture).toBe(1);
    expect(entry.problems).toEqual([expect.stringMatching(/odd-bed.*interactive block dropped/)]);
  });

  it('links one character sheet (char_N.png) and one pet (pet.png)', async () => {
    const sheet = path.join(h.workspace, 'sheets', 'char_7.png');
    fs.mkdirSync(path.dirname(sheet), { recursive: true });
    fs.writeFileSync(sheet, png(128, 96));
    const character = await add(sheet);
    expect(character).toMatchObject({
      kind: 'image',
      origin: 'linked',
      counts: { furniture: 0, characters: 1, pets: 0 },
      problems: [],
    });
    const characters = newest(h.received, 'characterSpritesLoaded')!;
    expect(characters.characters as unknown[]).toHaveLength(1);

    // A pet is named by the manifest beside it, as in a pack…
    const named = path.join(h.workspace, 'my-dog', 'pet.png');
    fs.mkdirSync(path.dirname(named), { recursive: true });
    fs.writeFileSync(named, png(96, 96));
    fs.writeFileSync(
      path.join(path.dirname(named), 'manifest.json'),
      JSON.stringify({ id: 'my-dog', name: 'Rex' }),
    );
    const pet = await add(named);
    expect(pet).toMatchObject({ kind: 'image', counts: { furniture: 0, characters: 0, pets: 1 } });
    // …else by its folder's name.
    const unnamed = path.join(h.workspace, 'Biscuit', 'pet.png');
    fs.mkdirSync(path.dirname(unnamed), { recursive: true });
    fs.writeFileSync(unnamed, png(96, 96));
    const second = await add(unnamed);
    const pets = newest(h.received, 'petSpritesLoaded')!;
    const names = pets.petNames as string[];
    expect(names[pet.loaded.pets[0] as number]).toBe('Rex');
    expect(names[second.loaded.pets[0] as number]).toBe('Biscuit');
  });

  it('refuses, to its sender alone, a path that is none of the three, and saves nothing', async () => {
    const other = await h.connectOffice();
    const saved = readConfig().externalAssets;
    const empty = path.join(h.workspace, 'just-docs');
    fs.mkdirSync(path.join(empty, 'docs'), { recursive: true });
    const text = path.join(h.workspace, 'notes.txt');
    fs.writeFileSync(text, 'hello');
    const cases: Array<[string, RegExp]> = [
      [empty, /nothing recognised/i],
      [path.join(h.workspace, 'no-such-thing'), /not found/i],
      [text, /png/i],
    ];
    for (const [assetPath, reason] of cases) {
      const before = h.received.length;
      const otherBefore = other.received.length;
      h.send({ type: 'addLinkedAsset', path: assetPath });
      const refused = await refusal(h.received, before);
      expect(refused).toEqual({
        type: 'externalAssetRejected',
        path: assetPath,
        reason: expect.stringMatching(reason),
      });
      expect(newest(other.received, 'externalAssetRejected', otherBefore)).toBeUndefined();
      expect(newest(other.received, 'externalAssetsLoaded', otherBefore)).toBeUndefined();
    }
    expect(readConfig().externalAssets).toEqual(saved);
  });

  it('refuses a PNG that is neither a character nor a pet: its name, or its size', async () => {
    const saved = readConfig().externalAssets;
    const dir = path.join(h.workspace, 'pngs');
    fs.mkdirSync(path.join(dir, 'tiny'), { recursive: true });
    const misnamed = path.join(dir, 'my-sprite.png');
    fs.writeFileSync(misnamed, png(128, 96));
    const small = path.join(dir, 'char_0.png');
    fs.writeFileSync(small, png(50, 50));
    const smallPet = path.join(dir, 'tiny', 'pet.png');
    fs.writeFileSync(smallPet, png(32, 32));
    const cases: Array<[string, RegExp]> = [
      [misnamed, /char_N\.png.*pet\.png/],
      [small, /50×50/],
      [smallPet, /32×32/],
    ];
    for (const [assetPath, reason] of cases) {
      const before = h.received.length;
      h.send({ type: 'addLinkedAsset', path: assetPath });
      expect((await refusal(h.received, before)).reason).toMatch(reason);
    }
    expect(readConfig().externalAssets).toEqual(saved);
  });

  it('reads a changed file again on Reload; a file gone stays listed, not found', async () => {
    const folder = path.join(h.workspace, 'my-sign');
    writeOneFurniture(folder, 'SOLO_SIGN', 'Sign');
    const furnitureEntry = await add(folder);
    const sheet = path.join(h.workspace, 'reload-sheets', 'char_0.png');
    fs.mkdirSync(path.dirname(sheet), { recursive: true });
    fs.writeFileSync(sheet, png(128, 96, 10));
    const imageEntry = await add(sheet);
    const sentBefore = JSON.stringify(newest(h.received, 'characterSpritesLoaded')!.characters);

    const manifestPath = path.join(folder, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, name: 'Neon Sign' }));
    fs.writeFileSync(sheet, png(128, 96, 250));
    let before = h.received.length;
    h.send({ type: 'reloadExternalAssets', id: furnitureEntry.id });
    await assetList(h.received, before);
    const furniture = await waitFor(
      () => newest(h.received, 'furnitureAssetsLoaded', before),
      'the furniture re-sent',
    );
    expect((furniture.catalog as Json[]).find((a) => a.id === 'SOLO_SIGN')?.name).toBe(
      'Neon Sign',
    );

    before = h.received.length;
    h.send({ type: 'reloadExternalAssets', id: imageEntry.id });
    await assetList(h.received, before);
    const characters = await waitFor(
      () => newest(h.received, 'characterSpritesLoaded', before),
      'the characters re-sent',
    );
    expect(JSON.stringify(characters.characters)).not.toBe(sentBefore);

    removeInTempDir(sheet);
    before = h.received.length;
    h.send({ type: 'reloadExternalAssets', id: imageEntry.id });
    const gone = (await assetList(h.received, before)).find((a) => a.id === imageEntry.id)!;
    expect(gone).toMatchObject({ kind: 'image', counts: { characters: 0 } });
    expect(gone.problems).toEqual([expect.stringMatching(/not found/i)]);
  });
});
