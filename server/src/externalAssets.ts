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
 * sheet) — detected once, when it is added (`detectExternalAsset`, externalAssetShape.ts,
 * which also reads one asset), and kept;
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
import type { ExternalAsset, ExternalAssetsLoaded } from '../../core/src/messages.js';
import {
  type LoadedAssets,
  type LoadedCharacterSprites,
  type LoadedPetSprites,
  loadFurnitureAssets,
  loadPetSprites,
  mergeLoadedAssets,
  mergePetSprites,
} from './assetLoader.js';
import {
  characterSpritesMessage,
  furnitureAssetsMessage,
  petSpritesMessage,
} from './assetMessages.js';
import {
  type ExternalAssetEntry,
  externalAssetId,
  readConfig,
  writeConfig,
} from './configPersistence.js';
import { IMPORT_REPLACED_PREFIX, IMPORT_STAGING_PREFIX } from './constants.js';
import {
  copyIntoStaging,
  findImport,
  importedAssetsDirectory,
  importedFolderOf,
  type ImportOutcome,
  type ImportRefusal,
} from './externalAssetImport.js';
import {
  detectExternalAsset,
  type ExternalAssetLoad,
  furnitureCount,
  isEmpty,
  loadedFurnitureIds,
  loadExternalAsset,
  NOTHING_RECOGNISED,
} from './externalAssetShape.js';
import { setExternalCharacterCount } from './paletteAssigner.js';
import { exists } from './pathKey.js';

/** The art external assets add to, as the office is sent it. */
export interface OfficeAssets {
  furniture: LoadedAssets | null;
  /** External characters only: the built-in cast is the character profiles. */
  characters: LoadedCharacterSprites;
  pets: LoadedPetSprites | null;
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
      { ...characterSpritesMessage(characters) },
      ...(pets ? [{ ...petSpritesMessage(pets) }] : []),
      ...(furniture ? [{ ...furnitureAssetsMessage(furniture) }] : []),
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
        this.withChosenPath(msg, 'link', (typed) => {
          this.enqueue(() => this.addLinked(typed, send));
        });
        return true;
      case 'importExternalAsset':
        this.withChosenPath(msg, 'import', (typed) =>
          this.importFromHost(typed, msg.replace === true, send),
        );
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

  /** `use` the path an add names: the one typed (at once, so it joins the
   *  queue in the order asked), else the host's picker's; nothing when none,
   *  or a blank one, was given. A failure is logged as the add's `what`. */
  private withChosenPath(
    msg: Record<string, unknown>,
    what: 'link' | 'import',
    use: (typed: string) => void | Promise<void>,
  ): void {
    void (async () => {
      const typed = typeof msg.path === 'string' ? msg.path : await this.surface.pick?.();
      if (!typed || !typed.trim()) return;
      await use(typed);
    })().catch((err: unknown) => console.error(`[Pixel Agents] External asset ${what}:`, err));
  }

  /** Import the path `typed` names on the host (VS Code's picker, or a typed
   *  path): a refusal or a collision is answered to its sender alone. */
  private async importFromHost(
    typed: string,
    replace: boolean,
    send: (message: Record<string, unknown>) => void,
  ): Promise<void> {
    const source = normalizePath(typed);
    const outcome = await this.importAsset((staging) => copyIntoStaging(source, staging), {
      replace,
      sentFrom: source,
    });
    if ('refused' in outcome) {
      send({
        type: 'externalAssetRejected',
        path: typed,
        reason: outcome.refused.reason,
        import: true,
      });
    } else if ('collision' in outcome) {
      send({ type: 'externalAssetImportCollision', path: source, name: outcome.collision });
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
    const shape = await detectExternalAsset(assetPath, 'link');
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
    stage: (staging: string) => Promise<ImportRefusal | null>,
    opts: { replace: boolean; sentFrom?: string },
  ): Promise<ImportOutcome> {
    const importsDir = importedAssetsDirectory();
    await fs.promises.mkdir(importsDir, { recursive: true });
    const staging = await fs.promises.mkdtemp(path.join(importsDir, IMPORT_STAGING_PREFIX));
    try {
      const refused = await stage(staging);
      const outcome: ImportOutcome = refused
        ? { refused }
        : await this.run(() => this.keepImport(staging, importsDir, opts));
      if ('refused' in outcome) {
        console.log(`[Pixel Agents] External asset import refused: ${outcome.refused.reason}`);
      }
      return outcome;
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
    if ('refused' in found) return found;
    const assetPath = found.file ? path.join(found.root, found.file) : found.root;
    const load = await loadExternalAsset({ kind: found.kind, path: assetPath });
    if (isEmpty(load)) {
      const reason = load.problems.join('; ') || NOTHING_RECOGNISED[found.kind];
      return { refused: { kind: 'notAnAsset', reason } };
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
      (err: unknown) => console.error('[Pixel Agents] External assets:', err),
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
