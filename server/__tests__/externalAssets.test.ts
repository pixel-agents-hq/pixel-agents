/**
 * External assets through their seam: a composed standalone server (as cli.ts
 * composes it) driven over /ws by offices. What an office can observe: the
 * list of external assets (`externalAssetsLoaded`: each entry's path, kind,
 * origin, counts, loaded ids and problems) in the connect snapshot and after
 * every change, the office's art re-sent through the usual asset messages, and
 * what a read-only office is (not) told and (cannot) change.
 */

import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { readConfig, writeConfig } from '../src/configPersistence.js';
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

  it('runs a load (VS Code: every office open) in turn with the changes, never between them', async () => {
    const assets = h.externalAssets!;
    const lamp = path.join(h.workspace, 'turn-lamp');
    writeOneFurniture(lamp, 'TURN_LAMP');
    let before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: lamp });
    const entry = await waitFor(
      async () => (await assetList(h.received, before)).find((a) => a.path === lamp),
      'the lamp listed',
    );
    const hasLamp = (loaded: { furniture: { catalog: Array<{ id: string }> } | null }) =>
      loaded.furniture?.catalog.some((a) => a.id === 'TURN_LAMP') ?? false;

    // Asked first, the load reads the list as it stands; the remove asked
    // after it applies once the load is done.
    before = h.received.length;
    const loading = assets.load();
    assets.handle({ type: 'removeExternalAsset', id: entry.id }, () => undefined);
    expect(hasLamp(await loading)).toBe(true);
    const list = await assetList(h.received, before);
    expect(list.some((a) => a.id === entry.id)).toBe(false);
    expect(hasLamp(assets.current())).toBe(false);

    // And a load asked after a change sees it.
    before = h.received.length;
    assets.handle({ type: 'addLinkedAsset', path: lamp }, () => undefined);
    expect(hasLamp(await assets.load())).toBe(true);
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
    expect((furniture.catalog as Json[]).find((a) => a.id === 'SOLO_SIGN')?.name).toBe('Neon Sign');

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

describe('external assets: the host’s picker (VS Code) holds up no other change', () => {
  /** The picker's answer, once the test gives it. */
  let answer: (picked: string | undefined) => void = () => undefined;
  let picks = 0;
  const h = useStandaloneOffice({
    name: 'pxl-external-assets-picker',
    externalAssets: true,
    pickExternalAsset: () => {
      picks++;
      return new Promise((resolve) => (answer = resolve));
    },
  });

  it('lets a remove and a reload finish while the picker is still open, then links what it chose', async () => {
    const lamp = path.join(h.workspace, 'lamp');
    writeOneFurniture(lamp, 'EARLY_LAMP');
    let before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: lamp });
    const entry = await waitFor(
      async () => (await assetList(h.received, before)).find((a) => a.path === lamp),
      'the lamp listed',
    );

    // The Link Asset dialog opens, and stays open.
    h.send({ type: 'addLinkedAsset' });
    await waitFor(() => picks === 1, 'the picker opened');

    before = h.received.length;
    h.send({ type: 'reloadExternalAssets' });
    await assetList(h.received, before);

    before = h.received.length;
    h.send({ type: 'removeExternalAsset', id: entry.id });
    expect(await assetList(h.received, before)).toEqual([]);

    // The dialog closes on a choice: linked in turn.
    const chosen = path.join(h.workspace, 'chosen');
    writeOneFurniture(chosen, 'CHOSEN_LAMP');
    before = h.received.length;
    answer(chosen);
    const [linked] = await assetList(h.received, before);
    expect(linked).toMatchObject({ path: chosen, kind: 'furniture', origin: 'linked' });
  });
});

// ── Imported assets ─────────────────────────────────────────

/** A file of an import: its relative path and bytes. */
interface SentFile {
  path: string;
  data: Buffer | string;
}

/** An import's body as the office sends it: the one-line list, a newline,
 *  then each file's bytes. `list` overrides the list (a lie about sizes). */
function importBody(files: SentFile[], list?: unknown): Buffer {
  const parts = files.map((f) => (typeof f.data === 'string' ? Buffer.from(f.data) : f.data));
  const header = list ?? { files: files.map((f, i) => ({ path: f.path, size: parts[i].length })) };
  return Buffer.concat([Buffer.from(`${JSON.stringify(header)}\n`), ...parts]);
}

function furnitureFiles(folder: string, id: string, name = id.toLowerCase()): SentFile[] {
  const prefix = folder ? `${folder}/` : '';
  return [
    {
      path: `${prefix}manifest.json`,
      data: JSON.stringify({
        id,
        name,
        category: 'decor',
        type: 'asset',
        width: 16,
        height: 16,
        footprintW: 1,
        footprintH: 1,
      }),
    },
    { path: `${prefix}${id}.png`, data: png(16, 16) },
  ];
}

describe('external assets: imported from the office’s device', () => {
  const h = useStandaloneOffice({ name: 'pxl-imported-assets', externalAssets: true });
  const importsDir = () => path.join(h.home, '.pixel-agents', 'imported-assets');
  /** What the office's imports folder holds: one folder per kept import, and
   *  never a staging or set-aside folder once an answer is out. */
  const kept = () => (fs.existsSync(importsDir()) ? fs.readdirSync(importsDir()).sort() : []);

  async function send(
    body: Buffer,
    opts: { token?: string | null; replace?: boolean; origin?: string } = {},
  ): Promise<{ status: number; json: Json }> {
    const query = new URLSearchParams();
    if (opts.token !== null) query.set('token', opts.token ?? h.token);
    if (opts.replace) query.set('replace', '1');
    const res = await fetch(
      `http://127.0.0.1:${String(h.port)}/api/external-assets/import?${query.toString()}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          ...(opts.origin ? { origin: opts.origin } : {}),
        },
        body: new Uint8Array(body),
      },
    );
    return { status: res.status, json: (await res.json()) as Json };
  }

  async function imported(body: Buffer, opts: { replace?: boolean } = {}): Promise<Json> {
    const before = h.received.length;
    const answer = await send(body, opts);
    expect(answer.status).toBe(200);
    return waitFor(
      async () => (await assetList(h.received, before)).find((a) => a.id === answer.json.id),
      'the import listed',
    );
  }

  it('imports one furniture sent as a folder: kept in the office’s folder, in every office’s palette', async () => {
    const other = await h.connectOffice();
    const otherBefore = other.received.length;
    const entry = await imported(
      importBody(furnitureFiles('My Chair', 'SENT_CHAIR', 'Sent Chair')),
    );
    expect(entry).toMatchObject({
      kind: 'furniture',
      origin: 'imported',
      path: path.join(importsDir(), 'sent_chair'),
      counts: { furniture: 1, characters: 0, pets: 0 },
      loaded: { furniture: ['SENT_CHAIR'] },
      problems: [],
    });
    expect(fs.readdirSync(entry.path as string).sort()).toEqual([
      'SENT_CHAIR.png',
      'manifest.json',
    ]);
    expect(kept()).toEqual(['sent_chair']);
    const furniture = await waitFor(
      () => newest(other.received, 'furnitureAssetsLoaded', otherBefore),
      'the furniture re-sent',
    );
    expect((furniture.catalog as Json[]).find((a) => a.id === 'SENT_CHAIR')).toMatchObject({
      name: 'Sent Chair',
    });
    await assetList(other.received, otherBefore);
  });

  it('imports each shape: loose furniture files, a pack folder, a character sheet, a pet', async () => {
    const loose = await imported(importBody(furnitureFiles('', 'LOOSE_LAMP')));
    expect(loose).toMatchObject({ kind: 'furniture', path: path.join(importsDir(), 'loose_lamp') });

    const pack = await imported(
      importBody([
        ...furnitureFiles('Cozy Pack/assets/furniture/COZY_RUG', 'COZY_RUG'),
        { path: 'Cozy Pack/assets/characters/char_0.png', data: png(128, 96) },
      ]),
    );
    expect(pack).toMatchObject({
      kind: 'pack',
      path: path.join(importsDir(), 'cozy-pack'),
      counts: { furniture: 1, characters: 1, pets: 0 },
    });

    const sheet = await imported(importBody([{ path: 'char_4.png', data: png(128, 96) }]));
    expect(sheet).toMatchObject({
      kind: 'image',
      path: path.join(importsDir(), 'char_4', 'char_4.png'),
      counts: { characters: 1 },
    });

    const pet = await imported(
      importBody([
        { path: 'Rex/manifest.json', data: JSON.stringify({ id: 'rex', name: 'Rex' }) },
        { path: 'Rex/pet.png', data: png(96, 96) },
      ]),
    );
    expect(pet).toMatchObject({
      kind: 'image',
      path: path.join(importsDir(), 'rex', 'pet.png'),
      counts: { pets: 1 },
    });
    expect((newest(h.received, 'petSpritesLoaded')!.petNames as string[]).includes('Rex')).toBe(
      true,
    );
    expect(kept()).toEqual(['char_4', 'cozy-pack', 'loose_lamp', 'rex']);
  });

  it('refuses an import that is not an asset, with the reason, and keeps nothing', async () => {
    const cases: Array<[SentFile[], RegExp]> = [
      [[{ path: 'notes/readme.txt', data: 'hello' }], /nothing recognised/i],
      [[{ path: 'char_1.png', data: png(10, 10) }], /char_1\.png|size|128/i],
      [
        [
          { path: 'Broken/manifest.json', data: '{ not json' },
          { path: 'Broken/x.png', data: png(16, 16) },
        ],
        /Broken/,
      ],
    ];
    for (const [files, reason] of cases) {
      const answer = await send(importBody(files));
      expect(answer.status).toBe(422);
      expect(answer.json.error).toMatch(reason);
      expect(kept()).toEqual([]);
    }
    expect(readConfig().externalAssets).toEqual([]);
  });

  it('refuses a path that would leave the import’s folder, writing nothing', async () => {
    const outside = path.join(h.home, 'escaped.png');
    for (const bad of [
      '../escaped.png',
      'Chair/../../escaped.png',
      '/tmp/escaped.png',
      'C:/escaped.png',
      'c:escaped.png',
      'Chair\\..\\escaped.png',
      'Chair//x.png',
      'Chair/./x.png',
      'Chair/x\u0000.png',
      '',
    ]) {
      const answer = await send(
        importBody([...furnitureFiles('Chair', 'ESCAPE_CHAIR'), { path: bad, data: png(16, 16) }]),
      );
      expect(answer.status, bad).toBe(400);
      expect(answer.json.error).toMatch(/not a path inside the import/i);
      expect(kept()).toEqual([]);
    }
    expect(fs.existsSync(outside)).toBe(false);
    expect(fs.existsSync(path.join(h.home, '.pixel-agents', 'escaped.png'))).toBe(false);
  });

  it('refuses past the size and file caps, and a body that does not match its list', async () => {
    // Declared past the cap: refused before a byte of a file is written.
    let answer = await send(
      importBody([], { files: [{ path: 'big.png', size: 50 * 1024 * 1024 + 1 }] }),
    );
    expect(answer.status).toBe(413);
    expect(answer.json.error).toMatch(/too large.*50 MB/i);
    expect(kept()).toEqual([]);

    answer = await send(
      importBody([], {
        files: Array.from({ length: 2001 }, (_, i) => ({ path: `f${String(i)}.png`, size: 0 })),
      }),
    );
    expect(answer.status).toBe(413);
    expect(answer.json.error).toMatch(/too many files/i);
    expect(kept()).toEqual([]);

    // More bytes than the list says (past it, the cap is never reached).
    const files = furnitureFiles('Liar', 'LIAR_CHAIR');
    const honest = importBody(files);
    answer = await send(Buffer.concat([honest, Buffer.from('extra bytes')]));
    expect(answer.status).toBe(400);
    expect(answer.json.error).toMatch(/more bytes/i);
    expect(kept()).toEqual([]);

    // Fewer: the last file cut short.
    answer = await send(honest.subarray(0, honest.length - 10));
    expect(answer.status).toBe(400);
    expect(answer.json.error).toMatch(/ended early/i);
    expect(kept()).toEqual([]);
    expect(readConfig().externalAssets).toEqual([]);
  });

  it('answers a name an earlier import goes by, then replaces it on confirmation', async () => {
    const first = await imported(importBody(furnitureFiles('Desk A', 'TWIN_DESK', 'First Desk')));
    const second = importBody(furnitureFiles('Desk B', 'TWIN_DESK', 'Second Desk'));

    const answer = await send(second);
    expect(answer).toEqual({ status: 409, json: { collision: 'twin_desk' } });
    const manifest = () =>
      JSON.parse(fs.readFileSync(path.join(first.path as string, 'manifest.json'), 'utf8')) as Json;
    expect(manifest().name).toBe('First Desk');
    expect(kept()).toEqual(['twin_desk']);

    const before = h.received.length;
    const replaced = await imported(second, { replace: true });
    expect(replaced).toMatchObject({ id: first.id, path: first.path, origin: 'imported' });
    expect(manifest().name).toBe('Second Desk');
    expect(kept()).toEqual(['twin_desk']);
    expect(readConfig().externalAssets.map((e) => e.id)).toEqual([first.id]);
    const furniture = await waitFor(
      () => newest(h.received, 'furnitureAssetsLoaded', before),
      'the furniture re-sent',
    );
    expect((furniture.catalog as Json[]).find((a) => a.id === 'TWIN_DESK')?.name).toBe(
      'Second Desk',
    );
  });

  it('names a pet sent as loose files by its manifest, so two different pets are both kept', async () => {
    const looseCat = importBody([
      { path: 'manifest.json', data: JSON.stringify({ id: 'whiskers', name: 'Whiskers' }) },
      { path: 'pet.png', data: png(96, 96) },
    ]);
    const cat = await imported(looseCat);
    expect(cat).toMatchObject({
      kind: 'image',
      path: path.join(importsDir(), 'whiskers', 'pet.png'),
    });
    const dog = await imported(
      importBody([
        { path: 'manifest.json', data: JSON.stringify({ id: 'biscuit', name: 'Biscuit' }) },
        { path: 'pet.png', data: png(96, 96, 120) },
      ]),
    );
    expect(dog).toMatchObject({
      kind: 'image',
      path: path.join(importsDir(), 'biscuit', 'pet.png'),
    });
    expect(kept()).toEqual(['biscuit', 'whiskers']);
    const names = newest(h.received, 'petSpritesLoaded')!.petNames as string[];
    expect(names).toEqual(expect.arrayContaining(['Whiskers', 'Biscuit']));

    // The same pet again is still a collision.
    expect(await send(looseCat)).toEqual({ status: 409, json: { collision: 'whiskers' } });
    expect(kept()).toEqual(['biscuit', 'whiskers']);
  });

  it('names a pet sheet picked on the host by the folder it is in', async () => {
    const names: string[] = [];
    for (const folder of ['Mittens', 'Rufus']) {
      const sheet = path.join(h.workspace, 'pets', folder, 'pet.png');
      fs.mkdirSync(path.dirname(sheet), { recursive: true });
      fs.writeFileSync(sheet, png(96, 96));
      const before = h.received.length;
      h.send({ type: 'importExternalAsset', path: sheet });
      const entry = await waitFor(
        async () =>
          (await assetList(h.received, before)).find(
            (a) => a.origin === 'imported' && !names.includes(a.path as string),
          ),
        'the pet listed',
      );
      names.push(entry.path as string);
    }
    expect(names).toEqual([
      path.join(importsDir(), 'mittens', 'pet.png'),
      path.join(importsDir(), 'rufus', 'pet.png'),
    ]);
    expect(kept()).toEqual(['mittens', 'rufus']);
  });

  it('refuses an import without the token, under a Host not allowed, or from a read-only office', async () => {
    const body = importBody(furnitureFiles('Guarded', 'GUARD_CHAIR'));
    expect((await send(body, { token: null })).status).toBe(401);
    expect((await send(body, { token: 'not-the-token' })).status).toBe(401);
    expect((await send(body, { origin: 'http://evil.example' })).status).toBe(403);

    // A tokened request under a Host the server was not told of (a rebound name).
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: h.port,
          method: 'POST',
          path: `/api/external-assets/import?token=${h.token}`,
          headers: { host: 'evil.example', 'content-type': 'application/octet-stream' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end(body);
    });
    expect(status).toBe(403);

    // A read-only office has no token to send: it is the untokened request,
    // and over /ws it cannot import from a path either.
    const viewer = await h.connectOffice({ privileged: false });
    const source = path.join(h.workspace, 'viewer-chair');
    writeOneFurniture(source, 'VIEWER_CHAIR');
    h.send({ type: 'importExternalAsset', path: source }, viewer.socket);
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(kept()).toEqual([]);
    expect(readConfig().externalAssets).toEqual([]);
  });

  it('removes an imported asset: its folder is deleted, and only its own', async () => {
    const keep = await imported(importBody(furnitureFiles('Keep', 'KEEP_LAMP')));
    const gone = await imported(importBody(furnitureFiles('Gone', 'GONE_LAMP')));
    const linked = path.join(h.workspace, 'linked-lamp');
    writeOneFurniture(linked, 'LINKED_LAMP');
    let before = h.received.length;
    h.send({ type: 'addLinkedAsset', path: linked });
    const linkedEntry = await waitFor(
      async () => (await assetList(h.received, before)).find((a) => a.path === linked),
      'the linked asset listed',
    );

    before = h.received.length;
    h.send({ type: 'removeExternalAsset', id: gone.id });
    const list = await waitFor(async () => {
      const assets = await assetList(h.received, before);
      return assets.some((a) => a.id === gone.id) ? undefined : assets;
    }, 'the import gone from the list');
    expect(list.map((a) => a.id)).toEqual([keep.id, linkedEntry.id]);
    expect(kept()).toEqual(['keep_lamp']);

    before = h.received.length;
    h.send({ type: 'removeExternalAsset', id: linkedEntry.id });
    await waitFor(async () => {
      const assets = await assetList(h.received, before);
      return assets.some((a) => a.id === linkedEntry.id) ? undefined : assets;
    }, 'the linked asset gone from the list');
    expect(fs.readdirSync(linked).sort()).toEqual(['LINKED_LAMP.png', 'manifest.json']);
    expect(kept()).toEqual(['keep_lamp']);
  });

  it('never deletes outside its folder: an imported entry pointing elsewhere is only forgotten', async () => {
    const elsewhere = path.join(h.workspace, 'not-ours');
    writeOneFurniture(elsewhere, 'NOT_OURS');
    const cfg = readConfig();
    cfg.externalAssets.push({
      id: 'hand-edited',
      kind: 'furniture',
      origin: 'imported',
      path: elsewhere,
    });
    writeConfig(cfg);
    const before = h.received.length;
    h.send({ type: 'removeExternalAsset', id: 'hand-edited' });
    await waitFor(async () => {
      const assets = await assetList(h.received, before);
      return assets.some((a) => a.id === 'hand-edited') ? undefined : assets;
    }, 'the entry forgotten');
    expect(fs.readdirSync(elsewhere).sort()).toEqual(['NOT_OURS.png', 'manifest.json']);
  });

  it('imports by a path on the host (VS Code’s picker): a copy, the same check and collision rule', async () => {
    const source = path.join(h.workspace, 'host-chair');
    writeOneFurniture(source, 'HOST_CHAIR', 'Host Chair');
    let before = h.received.length;
    h.send({ type: 'importExternalAsset', path: source });
    const entry = await waitFor(
      async () => (await assetList(h.received, before)).find((a) => a.origin === 'imported'),
      'the import listed',
    );
    expect(entry).toMatchObject({ kind: 'furniture', path: path.join(importsDir(), 'host_chair') });
    // A copy: the user's files stay where they were.
    expect(fs.readdirSync(source).sort()).toEqual(['HOST_CHAIR.png', 'manifest.json']);

    before = h.received.length;
    h.send({ type: 'importExternalAsset', path: source });
    expect(
      await waitFor(
        () => newest(h.received, 'externalAssetImportCollision', before),
        'the collision',
      ),
    ).toMatchObject({ path: source, name: 'host_chair' });

    // A link inside what was picked refuses the copy.
    const linkedOut = path.join(h.workspace, 'sneaky-chair');
    writeOneFurniture(linkedOut, 'SNEAKY_CHAIR');
    fs.symlinkSync(
      path.join(h.home, '.pixel-agents', 'config.json'),
      path.join(linkedOut, 'x.png'),
    );
    before = h.received.length;
    h.send({ type: 'importExternalAsset', path: linkedOut });
    expect(
      (await waitFor(() => newest(h.received, 'externalAssetRejected', before), 'the refusal'))
        .reason,
    ).toMatch(/link inside/i);
    expect(kept()).toEqual(['host_chair']);
  });
});
