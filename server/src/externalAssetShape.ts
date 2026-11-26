/**
 * What an external asset is, and one asset's load (CONTEXT.md → External
 * asset): paths in, a shape or a report out, no state. A path's kind — a pack
 * (a folder of many), one furniture (a folder holding its manifest), one image
 * (a character or pet sheet) — is decided once, when it is added
 * (`detectExternalAsset`, for a linked path and an import's folder alike), and
 * an entry is then read by that kind (`loadExternalAsset`), with what it
 * loaded and every problem found. ExternalAssets (externalAssets.ts) keeps the
 * list and composes the office's art from these loads.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { CharacterDirectionSprites } from '../../core/src/assets/types.js';
import type { ExternalAssetKind } from '../../core/src/messages.js';
import {
  type AssetProblems,
  imageKindOf,
  loadCharacterImage,
  type LoadedAssets,
  type LoadedPetSprites,
  loadExternalCharacterSprites,
  loadExternalPetSprites,
  loadFurnitureAssets,
  loadFurnitureFolder,
  loadPetImage,
} from './assetLoader.js';
import type { ExternalAssetEntry } from './configPersistence.js';

/** What one external asset gave, and what was wrong with it. */
export interface ExternalAssetLoad {
  furniture: LoadedAssets | null;
  characters: CharacterDirectionSprites[];
  pets: LoadedPetSprites | null;
  problems: string[];
}

/** The pack structure: a folder holding any of these under `assets/`. */
const PACK_FOLDERS = ['furniture', 'characters', 'pets'] as const;
/** The file that makes a folder one furniture (or names the pet beside it). */
export const MANIFEST = 'manifest.json';

const THE_THREE_SHAPES =
  'a pack (a folder holding assets/furniture, assets/characters or assets/pets), one furniture ' +
  '(a folder holding its manifest.json) or one image (a character sheet char_N.png, a pet sheet pet.png)';

/** How a path is being added: linked in place, or imported as a copy. */
export type AddVerb = 'link' | 'import';

/** Why a path that is none of the three shapes is refused, for the way it is added. */
export function nothingRecognised(verb: AddVerb): string {
  return `Nothing recognised: ${verb} ${THE_THREE_SHAPES}`;
}

/** Why an entry of a kind loaded nothing from files that were readable. */
export const NOTHING_RECOGNISED: Record<ExternalAssetKind, string> = {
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

export function isFolder(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function isFile(p: string): boolean {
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
 * import's folder; `verb` says which, for the sentence a path that is none of
 * the three is refused with): a folder with the pack structure is a pack; a
 * folder holding a furniture manifest is one furniture; a PNG named by the
 * naming rules (`char_N.png`, `pet.png`) whose sheet reads cleanly as its kind
 * is an image. Anything else is refused with the reason. An image is read here
 * with the loader itself, so a sheet of the wrong size is refused rather than
 * listed: it is neither a character nor a pet.
 */
export async function detectExternalAsset(
  assetPath: string,
  verb: AddVerb,
): Promise<ExternalAssetShape> {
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
    return { refused: nothingRecognised(verb) };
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
export async function loadExternalAsset(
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

/** The furniture ids a load gave that have art (an id without a sprite is not shown). */
export function loadedFurnitureIds(furniture: LoadedAssets | null): string[] {
  return furniture
    ? furniture.catalog.map((a) => a.id).filter((id) => furniture.sprites.has(id))
    : [];
}

/** Whether a load gave the office nothing at all. */
export function isEmpty(load: ExternalAssetLoad): boolean {
  return (
    loadedFurnitureIds(load.furniture).length === 0 &&
    load.characters.length === 0 &&
    (load.pets?.pets.length ?? 0) === 0
  );
}

/** Pieces of furniture (not their orientations and states) among `ids`. */
export function furnitureCount(furniture: LoadedAssets | null, ids: readonly string[]): number {
  if (!furniture) return 0;
  const shown = new Set(ids);
  return new Set(furniture.catalog.filter((a) => shown.has(a.id)).map((a) => a.groupId ?? a.id))
    .size;
}
