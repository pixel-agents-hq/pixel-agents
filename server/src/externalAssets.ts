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
 * place, never written). An entry whose files later go away or change shape
 * stays listed, with why it loaded nothing, until it is removed: its files
 * may come back (an unmounted drive), and Reload reads them again.
 */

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
   */
  async load(): Promise<OfficeAssets> {
    const root = this.surface.assetsRoot();
    [this.bundledFurniture, this.bundledPets] = root
      ? await Promise.all([loadFurnitureAssets(root), loadPetSprites(root)])
      : [null, null];
    this.loads.clear();
    await this.compose();
    return this.assets;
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
        this.enqueue(async () => {
          const typed = typeof msg.path === 'string' ? msg.path : await this.surface.pick?.();
          if (!typed || !typed.trim()) return;
          const assetPath = normalizePath(typed);
          if (
            readConfig().externalAssets.some((e) => e.origin === 'linked' && e.path === assetPath)
          ) {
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
        });
        return true;
      case 'removeExternalAsset':
        this.enqueue(async () => {
          const cfg = readConfig();
          const entry = cfg.externalAssets.find((e) => e.id === msg.id);
          if (!entry) return;
          // A linked asset is only forgotten: its files are the user's.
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

  private enqueue(change: () => Promise<void>): void {
    this.queue = this.queue
      .then(change)
      .catch((err: unknown) => console.error('[Pixel Agents] External assets:', err));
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
