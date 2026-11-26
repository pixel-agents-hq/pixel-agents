/**
 * External assets (CONTEXT.md → External asset, Linked asset): art the user
 * added that did not ship with Pixel Agents. ExternalAssets is the ONE owner
 * of them for every surface: the list (config.json `externalAssets`), the one
 * load (the bundled furniture and pets, then every external asset in list
 * order, each with its own report: what it loaded and the problems found), and
 * the office's messages — add, remove and reload, the list every privileged
 * office is told of (`externalAssetsLoaded`), and the art re-sent to every
 * office after each change through the usual asset messages. A surface brings
 * only where its bundled assets are, how to tell every office, and (VS Code)
 * its own picker.
 *
 * An entry's kind says how it is read — a pack (a folder of many), one
 * furniture (a folder holding its manifest), one image (a character or pet
 * sheet) — detected once, when it is added (`detectExternalAsset`), and kept;
 * its origin says whose files they are (linked: the user's own, read in
 * place, never written; imported: the office's own copy, one folder per
 * import in its imported-assets folder, deleted with the entry — see
 * `importAsset` and externalAssetImport.ts). An entry whose files later go
 * away or change shape stays listed, with why it loaded nothing, until it is removed: its files
 * may come back (an unmounted drive), and Reload reads them again.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import type { CharacterDirectionSprites } from '../../core/src/assets/types.js';
import type {
  ExternalAsset,
  ExternalAssetKind,
  ExternalAssetsLoaded,
} from '../../core/src/messages.js';
import {
  type AssetProblems,
  imageKindOf,
  loadCharacterImage,
  type LoadedAssets,
  type LoadedCharacterSprites,
  type LoadedPetSprites,
  loadExternalCharacterSprites,
  loadExternalPetSprites,
  loadFurnitureAssets,
  loadFurnitureFolder,
  loadPetImage,
  loadPetSprites,
  mergeLoadedAssets,
  mergePetSprites,
} from './assetLoader.js';
import {
  type ExternalAssetEntry,
  externalAssetId,
  readConfig,
  writeConfig,
} from './configPersistence.js';
import { IMPORT_REPLACED_PREFIX, IMPORT_STAGING_PREFIX } from './constants.js';
import {
  copyIntoStaging,
  importedAssetName,
  importedAssetsDirectory,
  importedFolderOf,
  ImportRefused,
} from './externalAssetImport.js';
import { setExternalCharacterCount } from './paletteAssigner.js';

/** The art external assets add to, as the office is sent it. */
export interface OfficeAssets {
  furniture: LoadedAssets | null;
  /** External characters only: the built-in cast is the character profiles. */
  characters: LoadedCharacterSprites;
  pets: LoadedPetSprites | null;
}

/** What one external asset gave, and what was wrong with it. */
interface ExternalAssetLoad {
  furniture: LoadedAssets | null;
  characters: CharacterDirectionSprites[];
  pets: LoadedPetSprites | null;
  problems: string[];
}

/** What a surface brings to its external assets. */
export interface ExternalAssetsSurface {
  /** The folder holding the bundled `assets/` (null while the surface doesn't know it yet). */
  assetsRoot(): string | null;
  /** The host's own picker (VS Code): the path chosen, or undefined. Absent =
   *  an add must name its path (the browser types it). */
  pick?(): Promise<string | undefined>;
  /** To every office: the art and the list (the list reaches privileged
   *  offices only, PRIVILEGED_BROADCAST_TYPES). */
  broadcast(message: Record<string, unknown>): void;
  /** The office's art after every change (add, remove, reload), for the
   *  surface's own readers (the connect snapshot's cache, the Pixel Office
   *  MCP's catalogue), before any office is told. */
  changed?(assets: OfficeAssets): void;
}

/** The pack structure: a folder holding any of these under `assets/`. */
const PACK_FOLDERS = ['furniture', 'characters', 'pets'] as const;
const MANIFEST = 'manifest.json';

const THE_THREE_SHAPES =
  'a pack (a folder holding assets/furniture, assets/characters or assets/pets), one furniture ' +
  '(a folder holding its manifest.json) or one image (a character sheet char_N.png, a pet sheet pet.png)';
const NOTHING_RECOGNISED: Record<ExternalAssetKind, string> = {
  pack: 'Nothing recognised: a pack keeps its art in assets/furniture, assets/characters or assets/pets',
  furniture: 'Nothing recognised: one furniture is a folder holding its manifest.json and images',
  image: 'Nothing recognised: an image is a character sheet (char_N.png) or a pet sheet (pet.png)',
};

/** Why a path cannot be read at all, or null when it can: its kind says
 *  whether a folder or a file is expected there. */
function unreadable(assetPath: string, kind: ExternalAssetKind | null): string | null {
  if (!path.isAbsolute(assetPath)) return 'Not found: give its full path';
  try {
    const stat = fs.statSync(assetPath);
    if (kind === 'image') {
      if (!stat.isFile()) return 'Not a file: an image is linked by its own path';
      fs.accessSync(assetPath, fs.constants.R_OK);
      return null;
    }
    if (kind !== null && !stat.isDirectory()) {
      return kind === 'pack'
        ? 'Not a folder: a pack is a folder holding assets/furniture, assets/characters or assets/pets'
        : 'Not a folder: one furniture is a folder holding its manifest.json';
    }
    if (stat.isDirectory()) fs.readdirSync(assetPath);
    else fs.accessSync(assetPath, fs.constants.R_OK);
    return null;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return 'Not found';
    return `Not readable (${code ?? (err instanceof Error ? err.message : String(err))})`;
  }
}

function isFolder(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** What a path is, by its shape, or why it is none of the three. */
export type ExternalAssetShape = { kind: ExternalAssetKind } | { refused: string };

/**
 * What a path on the host is, decided when it is added (linked, or an
 * import's folder): a folder with the pack structure is a pack; a folder
 * holding a furniture manifest is one furniture; a PNG named by the naming
 * rules (`char_N.png`, `pet.png`) whose sheet reads cleanly as its kind is an
 * image. Anything else is refused with the reason. An image is read here with
 * the loader itself, so a sheet of the wrong size is refused rather than
 * listed: it is neither a character nor a pet.
 */
export async function detectExternalAsset(assetPath: string): Promise<ExternalAssetShape> {
  const reason = unreadable(assetPath, null);
  if (reason) return { refused: reason };
  if (isFolder(assetPath)) {
    if (PACK_FOLDERS.some((sub) => isFolder(path.join(assetPath, 'assets', sub)))) {
      return { kind: 'pack' };
    }
    if (isFile(path.join(assetPath, MANIFEST))) {
      if (fs.readdirSync(assetPath).some((name) => imageKindOf(name) === 'pet')) {
        return {
          refused: "A pet's folder: link its pet.png, which is named by the manifest beside it",
        };
      }
      return { kind: 'furniture' };
    }
    return { refused: `Nothing recognised: link ${THE_THREE_SHAPES}` };
  }
  const name = path.basename(assetPath);
  if (!/\.png$/i.test(name)) {
    return {
      refused: `Not an asset: a file is linked only when it is a PNG image (char_N.png or pet.png)`,
    };
  }
  if (!imageKindOf(name)) {
    return {
      refused: `Neither a character nor a pet: an image is linked as a character sheet (char_N.png) or a pet sheet (pet.png), by its name`,
    };
  }
  const load = await loadExternalAsset({ kind: 'image', path: assetPath });
  if (load.problems.length > 0) return { refused: load.problems.join('; ') };
  return { kind: 'image' };
}

/** Read one external asset's files by its kind, with its report. Never throws. */
async function loadExternalAsset(
  entry: Pick<ExternalAssetEntry, 'kind' | 'path'>,
): Promise<ExternalAssetLoad> {
  const problems: string[] = [];
  const report: AssetProblems = (problem) => problems.push(problem);
  const nothing: ExternalAssetLoad = { furniture: null, characters: [], pets: null, problems };
  const reason = unreadable(entry.path, entry.kind);
  if (reason) {
    console.warn(`[AssetLoader] ⚠️  ${entry.path}: ${reason}`);
    problems.push(reason);
    return nothing;
  }
  let load: ExternalAssetLoad;
  if (entry.kind === 'pack') {
    const [furniture, characters, pets] = await Promise.all([
      loadFurnitureAssets(entry.path, report),
      loadExternalCharacterSprites(entry.path, report),
      loadExternalPetSprites(entry.path, report),
    ]);
    load = { furniture, characters: characters?.characters ?? [], pets, problems };
  } else if (entry.kind === 'furniture') {
    load = { ...nothing, furniture: await loadFurnitureFolder(entry.path, report) };
  } else {
    const image = imageKindOf(path.basename(entry.path));
    load =
      image === 'character'
        ? {
            ...nothing,
            characters: (await loadCharacterImage(entry.path, report))?.characters ?? [],
          }
        : image === 'pet'
          ? { ...nothing, pets: await loadPetImage(entry.path, report) }
          : nothing;
  }
  if (isEmpty(load) && problems.length === 0) problems.push(NOTHING_RECOGNISED[entry.kind]);
  return load;
}

function loadedFurnitureIds(furniture: LoadedAssets | null): string[] {
  return furniture
    ? furniture.catalog.map((a) => a.id).filter((id) => furniture.sprites.has(id))
    : [];
}

function isEmpty(load: ExternalAssetLoad): boolean {
  return (
    loadedFurnitureIds(load.furniture).length === 0 &&
    load.characters.length === 0 &&
    (load.pets?.pets.length ?? 0) === 0
  );
}

/** Pieces of furniture (not their orientations and states) among `ids`. */
function furnitureCount(furniture: LoadedAssets | null, ids: readonly string[]): number {
  if (!furniture) return 0;
  const shown = new Set(ids);
  return new Set(furniture.catalog.filter((a) => shown.has(a.id)).map((a) => a.groupId ?? a.id))
    .size;
}

/** A range of positions in a list the office is sent. */
function positions(from: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => from + i);
}

/** What an import came to: kept (its entry's id and the name its folder goes
 *  by), refused (why, and the HTTP status a route answers it with), or a
 *  collision with an earlier import of the same name (nothing kept: the
 *  office asks, then sends it again as a confirmed replace). */
export type ImportOutcome =
  | { imported: { id: string; name: string } }
  | { refused: string; status: ImportRefused['status'] }
  | { collision: string };

/** An import's asset, found in its staging folder. */
interface FoundImport {
  /** The folder that is moved into place (the staging folder, or the one
   *  folder it holds). */
  root: string;
  kind: ExternalAssetKind;
  /** An image's file, relative to `root`; null for a folder asset. */
  file: string | null;
  /** The folder it is kept under. */
  name: string;
}

function folderNames(folder: string): string[] {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
}

/** A furniture's or a pet's manifest `id`, the name it goes by, when it has one. */
function manifestId(folder: string): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(folder, MANIFEST), 'utf-8')) as {
      id?: unknown;
    };
    return typeof parsed.id === 'string' ? parsed.id : null;
  } catch {
    return null;
  }
}

/**
 * The asset an import's staging folder holds, by the same detection as a
 * linked path: the staging folder itself (files sent loose) or the one
 * folder it holds (a folder sent whole), and in either a lone character or
 * pet sheet. Refused (422) when it is none of the three; the last reason
 * found is the one told.
 *
 * Its name is the asset's own: a furniture's or a pet's manifest id, else
 * the folder it was sent in, else a character sheet's file name; a pet sheet
 * sent alone (always `pet.png`) takes the folder it was picked from on the
 * host (`sentFrom`) where there is one; else the kind.
 */
async function findImport(staging: string, sentFrom?: string): Promise<FoundImport> {
  const roots = [staging];
  const top = folderNames(staging);
  if (top.length === 1 && isFolder(path.join(staging, top[0]))) {
    roots.push(path.join(staging, top[0]));
  }
  let reason = `Nothing recognised: import ${THE_THREE_SHAPES}`;
  for (const root of roots) {
    let kind: ExternalAssetKind | null = null;
    let file: string | null = null;
    const shape = await detectExternalAsset(root);
    if ('kind' in shape) {
      kind = shape.kind;
    } else {
      // Detection speaks of linking; this is an import.
      reason = shape.refused.replace(/^Nothing recognised: link /, 'Nothing recognised: import ');
      const images = folderNames(root).filter(
        (name) => imageKindOf(name) !== null && isFile(path.join(root, name)),
      );
      if (images.length === 1) {
        const image = await detectExternalAsset(path.join(root, images[0]));
        if ('kind' in image) [kind, file] = [image.kind, images[0]];
        else reason = image.refused;
      }
    }
    if (!kind) continue;
    const character = file !== null && imageKindOf(file) === 'character';
    const pet = file !== null && !character;
    let raw = root === staging ? '' : path.basename(root);
    if (kind === 'furniture' || pet) raw = manifestId(root) ?? raw;
    if (character && raw === '') raw = file!.replace(/\.png$/i, '');
    if (pet && raw === '' && sentFrom && imageKindOf(path.basename(sentFrom)) === 'pet') {
      raw = path.basename(path.dirname(sentFrom));
    }
    const fallback = kind !== 'image' ? kind : character ? 'character' : 'pet';
    return { root, kind, file, name: importedAssetName(raw, fallback) };
  }
  throw new ImportRefused(422, reason);
}

function exists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

/** A typed path as stored: `~` is the host's home, surrounding blanks dropped. */
function normalizePath(typed: string): string {
  const trimmed = typed.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/')) return path.join(os.homedir(), trimmed.slice(2));
  return trimmed;
}

export class ExternalAssets {
  private bundledFurniture: LoadedAssets | null = null;
  private bundledPets: LoadedPetSprites | null = null;
  /** Each listed asset's last load, by id. */
  private readonly loads = new Map<string, ExternalAssetLoad>();
  private assets: OfficeAssets = { furniture: null, characters: { characters: [] }, pets: null };
  private list: ExternalAsset[] = [];
  /** Changes run one at a time, in the order asked. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly surface: ExternalAssetsSurface) {}

  /**
   * Read everything from disk: the bundled furniture and pets, then every
   * external asset listed. At startup (VS Code: every time its office opens).
   * Tells no office: the surface sends the art itself, as part of a connect.
   * In turn with the changes, so a load never runs between a change's steps.
   */
  load(): Promise<OfficeAssets> {
    return this.run(async () => {
      const root = this.surface.assetsRoot();
      [this.bundledFurniture, this.bundledPets] = root
        ? await Promise.all([loadFurnitureAssets(root), loadPetSprites(root)])
        : [null, null];
      this.loads.clear();
      await this.compose();
      return this.assets;
    });
  }

  /** The office's art as last loaded. */
  current(): OfficeAssets {
    return this.assets;
  }

  /** The list as privileged offices are told it. */
  message(): ExternalAssetsLoaded {
    return { type: 'externalAssetsLoaded', assets: this.list };
  }

  /** The art as every office is sent it, in the load order. */
  artMessages(): Array<Record<string, unknown>> {
    const { characters, pets, furniture } = this.assets;
    return [
      { type: 'characterSpritesLoaded', characters: characters.characters },
      ...(pets
        ? [
            {
              type: 'petSpritesLoaded',
              pets: pets.pets,
              petNames: pets.manifests.map((m) => m.name),
            },
          ]
        : []),
      ...(furniture
        ? [
            {
              type: 'furnitureAssetsLoaded',
              catalog: furniture.catalog,
              sprites: Object.fromEntries(furniture.sprites),
            },
          ]
        : []),
    ];
  }

  /**
   * An office's add, remove or reload (privileged: the gate is the caller's).
   * False for any other message. The answer goes to every office once the
   * files are read; `send` answers the sender alone where nothing changed.
   */
  handle(msg: Record<string, unknown>, send: (message: Record<string, unknown>) => void): boolean {
    switch (msg.type) {
      case 'addLinkedAsset':
        // The picker first, outside the queue: while its dialog is open no
        // other change waits behind it.
        void (async () => {
          const typed = typeof msg.path === 'string' ? msg.path : await this.surface.pick?.();
          if (!typed || !typed.trim()) return;
          this.enqueue(() => this.addLinked(typed, send));
        })().catch((err: unknown) => console.error('[Pixel Agents] External asset link:', err));
        return true;
      case 'importExternalAsset':
        void (async () => {
          const typed = typeof msg.path === 'string' ? msg.path : await this.surface.pick?.();
          if (!typed || !typed.trim()) return;
          const source = normalizePath(typed);
          const outcome = await this.importAsset((staging) => copyIntoStaging(source, staging), {
            replace: msg.replace === true,
            sentFrom: source,
          });
          if ('refused' in outcome) {
            send({
              type: 'externalAssetRejected',
              path: typed,
              reason: outcome.refused,
              import: true,
            });
          } else if ('collision' in outcome) {
            send({ type: 'externalAssetImportCollision', path: source, name: outcome.collision });
          }
        })().catch((err: unknown) => console.error('[Pixel Agents] External asset import:', err));
        return true;
      case 'removeExternalAsset':
        this.enqueue(async () => {
          const cfg = readConfig();
          const entry = cfg.externalAssets.find((e) => e.id === msg.id);
          if (!entry) return;
          // A linked asset is only forgotten: its files are the user's. An
          // imported one's copy goes with it: exactly its own folder, and
          // only when that folder is inside the office's own.
          if (entry.origin === 'imported') {
            const folder = importedFolderOf(entry.path, importedAssetsDirectory());
            if (folder) await fs.promises.rm(folder, { recursive: true, force: true });
            else
              console.warn(`[Pixel Agents] Not deleting ${entry.path}: outside the imports folder`);
          }
          cfg.externalAssets = cfg.externalAssets.filter((e) => e !== entry);
          writeConfig(cfg);
          this.loads.delete(entry.id);
          console.log(`[Pixel Agents] External asset removed: ${entry.path}`);
          await this.changed();
        });
        return true;
      case 'reloadExternalAssets':
        this.enqueue(async () => {
          if (typeof msg.id === 'string') this.loads.delete(msg.id);
          else this.loads.clear();
          await this.changed();
        });
        return true;
      default:
        return false;
    }
  }

  /** Link the path `typed` names (a change: run in turn with the others). */
  private async addLinked(
    typed: string,
    send: (message: Record<string, unknown>) => void,
  ): Promise<void> {
    const assetPath = normalizePath(typed);
    if (readConfig().externalAssets.some((e) => e.origin === 'linked' && e.path === assetPath)) {
      send({ ...this.message() });
      return;
    }
    const shape = await detectExternalAsset(assetPath);
    if ('refused' in shape) {
      // To its sender alone; nothing is saved.
      console.log(`[Pixel Agents] External asset refused: ${assetPath}: ${shape.refused}`);
      send({ type: 'externalAssetRejected', path: typed, reason: shape.refused });
      return;
    }
    const cfg = readConfig();
    const entry: ExternalAssetEntry = {
      id: externalAssetId('linked', assetPath),
      kind: shape.kind,
      origin: 'linked',
      path: assetPath,
    };
    cfg.externalAssets.push(entry);
    writeConfig(cfg);
    console.log(`[Pixel Agents] External asset linked: ${assetPath}`);
    await this.changed();
  }

  /**
   * Import one asset: `stage` puts its files into a staging folder made for
   * it inside the office's imported-assets folder (received from a browser,
   * or copied from the host); then, in turn with every other change, it is
   * detected and loaded with the same code as a linked asset and moved into
   * place with one rename only if it loads. A name an earlier import goes by
   * is a collision unless `replace` says the office confirmed it: the old copy
   * is set aside, the new one renamed in, the old one deleted. The staging
   * folder is gone in every outcome, a thrown error included. `sentFrom` is
   * the path on the host the files were copied from, when there is one: a pet
   * sheet alone is named by its folder there.
   */
  async importAsset(
    stage: (staging: string) => Promise<void>,
    opts: { replace: boolean; sentFrom?: string },
  ): Promise<ImportOutcome> {
    const importsDir = importedAssetsDirectory();
    await fs.promises.mkdir(importsDir, { recursive: true });
    const staging = await fs.promises.mkdtemp(path.join(importsDir, IMPORT_STAGING_PREFIX));
    try {
      await stage(staging);
      return await this.run(() => this.keepImport(staging, importsDir, opts));
    } catch (err) {
      if (err instanceof ImportRefused) {
        console.log(`[Pixel Agents] External asset import refused: ${err.reason}`);
        return { refused: err.reason, status: err.status };
      }
      throw err;
    } finally {
      await fs.promises.rm(staging, { recursive: true, force: true });
    }
  }

  private async keepImport(
    staging: string,
    importsDir: string,
    { replace, sentFrom }: { replace: boolean; sentFrom?: string },
  ): Promise<ImportOutcome> {
    const found = await findImport(staging, sentFrom);
    const assetPath = found.file ? path.join(found.root, found.file) : found.root;
    const load = await loadExternalAsset({ kind: found.kind, path: assetPath });
    if (isEmpty(load)) {
      throw new ImportRefused(422, load.problems.join('; ') || NOTHING_RECOGNISED[found.kind]);
    }

    const dest = path.join(importsDir, found.name);
    const cfg = readConfig();
    const ownsDest = (e: ExternalAssetEntry): boolean =>
      e.origin === 'imported' && importedFolderOf(e.path, importsDir) === dest;
    const onDisk = exists(dest);
    if ((onDisk || cfg.externalAssets.some(ownsDest)) && !replace) {
      return { collision: found.name };
    }
    if (onDisk) {
      // Never a moment with neither copy: the old one is set aside, the new
      // one renamed in (the old one back if that fails), then the old deleted.
      const aside = path.join(
        importsDir,
        `${IMPORT_REPLACED_PREFIX}${crypto.randomBytes(6).toString('hex')}`,
      );
      await fs.promises.rename(dest, aside);
      try {
        await fs.promises.rename(found.root, dest);
      } catch (err) {
        await fs.promises.rename(aside, dest);
        throw err;
      }
      await fs.promises.rm(aside, { recursive: true, force: true });
    } else {
      await fs.promises.rename(found.root, dest);
    }

    const entryPath = found.file ? path.join(dest, found.file) : dest;
    const entry: ExternalAssetEntry = {
      id: externalAssetId('imported', entryPath),
      kind: found.kind,
      origin: 'imported',
      path: entryPath,
    };
    // A replace keeps the earlier import's place in the list.
    const at = cfg.externalAssets.findIndex(ownsDest);
    for (const old of cfg.externalAssets.filter(ownsDest)) this.loads.delete(old.id);
    const others = cfg.externalAssets.filter((e) => !ownsDest(e));
    others.splice(at === -1 ? others.length : at, 0, entry);
    cfg.externalAssets = others;
    writeConfig(cfg);
    this.loads.delete(entry.id);
    console.log(`[Pixel Agents] External asset imported: ${entryPath}`);
    await this.changed();
    return { imported: { id: entry.id, name: found.name } };
  }

  /** Run a change in turn with the others; its result, or its error, to the caller. */
  private run<T>(change: () => Promise<T>): Promise<T> {
    const result = this.queue.then(change);
    this.queue = result.then(
      () => undefined,
      (err: unknown) => {
        // A refused import is an answer, told to its caller; anything else is a fault.
        if (!(err instanceof ImportRefused)) console.error('[Pixel Agents] External assets:', err);
      },
    );
    return result;
  }

  private enqueue(change: () => Promise<void>): void {
    this.run(change).catch(() => undefined);
  }

  /** After a change: compose, then tell every office the art and the list. */
  private async changed(): Promise<void> {
    await this.compose();
    this.surface.changed?.(this.assets);
    for (const message of this.artMessages()) this.surface.broadcast(message);
    this.surface.broadcast({ ...this.message() });
  }

  /**
   * The office's art from the bundled assets and every listed external asset,
   * in list order (later furniture of an id wins, characters and pets are
   * appended), each entry reading its files only when it has no load yet.
   */
  private async compose(): Promise<void> {
    const entries = readConfig().externalAssets;
    for (const entry of entries) {
      if (!this.loads.has(entry.id)) this.loads.set(entry.id, await loadExternalAsset(entry));
    }
    for (const id of [...this.loads.keys()]) {
      if (!entries.some((e) => e.id === id)) this.loads.delete(id);
    }

    let furniture = this.bundledFurniture;
    const characters: CharacterDirectionSprites[] = [];
    let pets = this.bundledPets;
    const list: ExternalAsset[] = [];
    for (const entry of entries) {
      const load = this.loads.get(entry.id)!;
      const furnitureIds = loadedFurnitureIds(load.furniture);
      const petsBefore = pets?.pets.length ?? 0;
      const petCount = load.pets?.pets.length ?? 0;
      list.push({
        id: entry.id,
        kind: entry.kind,
        origin: entry.origin,
        path: entry.path,
        counts: {
          furniture: furnitureCount(load.furniture, furnitureIds),
          characters: load.characters.length,
          pets: petCount,
        },
        loaded: {
          furniture: furnitureIds,
          characters: positions(characters.length, load.characters.length),
          pets: positions(petsBefore, petCount),
        },
        problems: [...load.problems],
      });
      if (load.furniture) {
        furniture = furniture ? mergeLoadedAssets(furniture, load.furniture) : load.furniture;
      }
      characters.push(...load.characters);
      if (load.pets) pets = pets ? mergePetSprites(pets, load.pets) : load.pets;
    }

    // Palettes past the profiles wear these: the server's ceiling follows them.
    setExternalCharacterCount(characters.length);
    this.assets = { furniture, characters: { characters }, pets };
    this.list = list;
  }
}
