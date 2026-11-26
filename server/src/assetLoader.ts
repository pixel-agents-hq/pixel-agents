/**
 * Asset Loader - PNG → SpriteData for the office's art: the default layout,
 * floor, wall and carpet tiles, character and pet sheets (bundled and
 * external), and the VS Code send helpers (each posts its message from
 * assetMessages.ts). The furniture is read by furnitureLoader.ts, re-exported
 * here so every import of the loaders holds.
 */

import * as fs from 'fs';
import * as path from 'path';
import type * as vscode from 'vscode';

import {
  CHAR_FRAME_H,
  CHAR_FRAME_W,
  CHAR_FRAMES_PER_ROW,
  CHARACTER_DIRECTIONS,
  MAX_PET_PNG_SIZE,
  PET_IMAGE_HEIGHT,
  PET_IMAGE_WIDTH,
  WALL_BITMASK_COUNT,
} from '../../core/src/assets/constants.js';
import type { FurnitureAsset } from '../../core/src/assets/manifestUtils.js';
import {
  decodeCharacterPng,
  decodeFloorPng,
  decodePetPng,
  parseCarpetPng,
  parseWallPng,
} from '../../core/src/assets/pngDecoder.js';
import { LEGACY_SHEET_W } from '../../core/src/assets/seatedFrame.js';
import type {
  CharacterDirectionSprites,
  PetManifest,
  PetSpriteFrames,
} from '../../core/src/assets/types.js';

/** A character sheet's size (a sheet from before the seated frame is narrower: LEGACY_SHEET_W). */
const CHAR_SHEET_WIDTH = CHAR_FRAME_W * CHAR_FRAMES_PER_ROW;
const CHAR_SHEET_HEIGHT = CHAR_FRAME_H * CHARACTER_DIRECTIONS.length;

/** The naming rules external art follows: a character sheet is `char_N.png`,
 *  a pet's sheet `pet.png`. A pack's folders and a single linked image alike. */
export const CHARACTER_SHEET_FILE = /^char_(\d+)\.png$/i;
export const PET_SHEET_FILE = /^pet\.png$/i;

/** What a single image is, by its file name: a character, a pet, or neither. */
export function imageKindOf(fileName: string): 'character' | 'pet' | null {
  if (CHARACTER_SHEET_FILE.test(fileName)) return 'character';
  if (PET_SHEET_FILE.test(fileName)) return 'pet';
  return null;
}
export type { CharacterDirectionSprites } from '../../core/src/assets/types.js';
export type { PetManifest, PetSpriteFrames } from '../../core/src/assets/types.js';

import {
  characterSpritesMessage,
  furnitureAssetsMessage,
  petSpritesMessage,
} from './assetMessages.js';
import { LAYOUT_REVISION_KEY } from './constants.js';
import { type AssetProblems, type LoadedAssets, pngSize, warnTo } from './furnitureLoader.js';

export type { FurnitureAsset };

export {
  type AssetProblems,
  type LoadedAssets,
  loadFurnitureAssets,
  loadFurnitureFolder,
  mergeLoadedAssets,
  pngSize,
} from './furnitureLoader.js';

// ── Default layout loading ───────────────────────────────────

/**
 * Load the bundled default layout with the highest revision.
 * Scans for assets/default-layout-{N}.json files and picks the one
 * with the largest N. Falls back to assets/default-layout.json for
 * backward compatibility.
 */
export function loadDefaultLayout(assetsRoot: string): Record<string, unknown> | null {
  const assetsDir = path.join(assetsRoot, 'assets');
  try {
    // Scan for versioned default layouts: default-layout-{N}.json
    let bestRevision = 0;
    let bestPath: string | null = null;

    if (fs.existsSync(assetsDir)) {
      for (const file of fs.readdirSync(assetsDir)) {
        const match = /^default-layout-(\d+)\.json$/.exec(file);
        if (match) {
          const rev = parseInt(match[1], 10);
          if (rev > bestRevision) {
            bestRevision = rev;
            bestPath = path.join(assetsDir, file);
          }
        }
      }
    }

    // Fall back to unversioned default-layout.json
    if (!bestPath) {
      const fallback = path.join(assetsDir, 'default-layout.json');
      if (fs.existsSync(fallback)) {
        bestPath = fallback;
      }
    }

    if (!bestPath) {
      console.log('[AssetLoader] No default layout found in:', assetsDir);
      return null;
    }

    const content = fs.readFileSync(bestPath, 'utf-8');
    const layout = JSON.parse(content) as Record<string, unknown>;
    // Ensure layoutRevision matches the file's revision number
    if (bestRevision > 0 && !layout[LAYOUT_REVISION_KEY]) {
      layout[LAYOUT_REVISION_KEY] = bestRevision;
    }
    console.log(
      `[AssetLoader] Loaded default layout (${layout.cols}×${layout.rows}, revision ${layout[LAYOUT_REVISION_KEY] ?? 0}) from ${path.basename(bestPath)}`,
    );
    return layout;
  } catch (err) {
    console.error(
      `[AssetLoader] Error loading default layout: ${err instanceof Error ? err.message : err}`,
    );
    return null;
  }
}

// ── Wall tile loading ────────────────────────────────────────

interface LoadedWallTiles {
  /** Array of wall sets, each containing 16 sprites indexed by bitmask (N=1,E=2,S=4,W=8) */
  sets: string[][][][];
}

/**
 * Load wall tile sets from assets/walls/ folder.
 * Each file is named wall_N.png (e.g. wall_0.png, wall_1.png, ...).
 * Files are loaded in numeric order; each PNG is a 64×128 grid of 16 bitmask pieces.
 */
export async function loadWallTiles(assetsRoot: string): Promise<LoadedWallTiles | null> {
  try {
    const wallsDir = path.join(assetsRoot, 'assets', 'walls');
    if (!fs.existsSync(wallsDir)) {
      console.log('[AssetLoader] No walls/ directory found at:', wallsDir);
      return null;
    }

    console.log('[AssetLoader] Loading wall tiles from:', wallsDir);

    // Find all wall_N.png files and sort by index
    const entries = fs.readdirSync(wallsDir);
    const wallFiles: { index: number; filename: string }[] = [];
    for (const entry of entries) {
      const match = /^wall_(\d+)\.png$/i.exec(entry);
      if (match) {
        wallFiles.push({ index: parseInt(match[1], 10), filename: entry });
      }
    }

    if (wallFiles.length === 0) {
      console.log('[AssetLoader] No wall_N.png files found in walls/');
      return null;
    }

    wallFiles.sort((a, b) => a.index - b.index);

    const sets: string[][][][] = [];
    for (const { filename } of wallFiles) {
      const filePath = path.join(wallsDir, filename);
      const pngBuffer = fs.readFileSync(filePath);
      const sprites = parseWallPng(pngBuffer);
      sets.push(sprites);
    }

    console.log(
      `[AssetLoader] ✅ Loaded ${sets.length} wall tile set(s) (${sets.length * WALL_BITMASK_COUNT} pieces total)`,
    );
    return { sets };
  } catch (err) {
    console.error(
      `[AssetLoader] ❌ Error loading wall tiles: ${err instanceof Error ? err.message : err}`,
    );
    return null;
  }
}

/**
 * Send wall tiles to webview
 */
export function sendWallTilesToWebview(webview: vscode.Webview, wallTiles: LoadedWallTiles): void {
  webview.postMessage({
    type: 'wallTilesLoaded',
    sets: wallTiles.sets,
  });
  console.log(`📤 Sent ${wallTiles.sets.length} wall tile set(s) to webview`);
}

// ── Carpet tile loading ─────────────────────────────────────

export interface LoadedCarpetTiles {
  /**
   * Carpet sprite sets indexed [variant][msCase][row][col].
   *   variant: PNG file index (sorted numerically by carpet_N.png suffix)
   *   msCase:  marching-squares case 0..15
   *   row/col: pixel coordinates within the 16×16 sprite
   */
  sets: string[][][][];
}

/**
 * Load all carpet auto-tile PNGs from <assetsRoot>/assets/carpets/.
 * Scans for files named `carpet_N.png`, sorts numerically by N, parses each
 * via parseCarpetPng. Returns null if the directory is missing or contains
 * no matching files. Mirrors loadWallTiles structurally.
 */
export async function loadCarpetTiles(assetsRoot: string): Promise<LoadedCarpetTiles | null> {
  try {
    const carpetsDir = path.join(assetsRoot, 'assets', 'carpets');
    if (!fs.existsSync(carpetsDir)) {
      console.log('[AssetLoader] No carpets/ directory found at:', carpetsDir);
      return null;
    }

    console.log('[AssetLoader] Loading carpet tiles from:', carpetsDir);

    const entries = fs.readdirSync(carpetsDir);
    const carpetFiles: { index: number; filename: string }[] = [];
    for (const entry of entries) {
      const match = /^carpet_(\d+)\.png$/i.exec(entry);
      if (match) {
        carpetFiles.push({ index: parseInt(match[1], 10), filename: entry });
      }
    }

    if (carpetFiles.length === 0) {
      console.log('[AssetLoader] No carpet_N.png files found in carpets/');
      return null;
    }

    carpetFiles.sort((a, b) => a.index - b.index);

    const sets: string[][][][] = [];
    for (const { filename } of carpetFiles) {
      const filePath = path.join(carpetsDir, filename);
      const pngBuffer = fs.readFileSync(filePath);
      const sprites = parseCarpetPng(pngBuffer);
      sets.push(sprites);
    }

    console.log(`[AssetLoader] ✅ Loaded ${sets.length} carpet tile variant(s)`);
    return { sets };
  } catch (err) {
    console.error(
      `[AssetLoader] ❌ Error loading carpet tiles: ${err instanceof Error ? err.message : err}`,
    );
    return null;
  }
}

/**
 * Send carpet tiles to webview (VS Code adapter convenience). The standalone
 * WebSocket path sends from clientMessageHandler.ts using AssetCache.carpetTiles.
 */
export function sendCarpetTilesToWebview(
  webview: vscode.Webview,
  carpetTiles: LoadedCarpetTiles,
): void {
  webview.postMessage({
    type: 'carpetTilesLoaded',
    sets: carpetTiles.sets,
  });
  console.log(`📤 Sent ${carpetTiles.sets.length} carpet tile variant(s) to webview`);
}

interface LoadedFloorTiles {
  sprites: string[][][]; // N sprites (one per floor_N.png), each 16x16 SpriteData
}

/**
 * Load floor tile patterns from assets/floors/ folder.
 * Each file is named floor_N.png (e.g. floor_0.png, floor_1.png, ...).
 * Files are loaded in numeric order; each PNG is a 16×16 grayscale tile.
 */
export async function loadFloorTiles(assetsRoot: string): Promise<LoadedFloorTiles | null> {
  try {
    const floorsDir = path.join(assetsRoot, 'assets', 'floors');
    if (!fs.existsSync(floorsDir)) {
      console.log('[AssetLoader] No floors/ directory found at:', floorsDir);
      return null;
    }

    console.log('[AssetLoader] Loading floor tiles from:', floorsDir);

    // Find all floor_N.png files and sort by index
    const entries = fs.readdirSync(floorsDir);
    const floorFiles: { index: number; filename: string }[] = [];
    for (const entry of entries) {
      const match = /^floor_(\d+)\.png$/i.exec(entry);
      if (match) {
        floorFiles.push({ index: parseInt(match[1], 10), filename: entry });
      }
    }

    if (floorFiles.length === 0) {
      console.log('[AssetLoader] No floor_N.png files found in floors/');
      return null;
    }

    floorFiles.sort((a, b) => a.index - b.index);

    const sprites: string[][][] = [];
    for (const { filename } of floorFiles) {
      const filePath = path.join(floorsDir, filename);
      const pngBuffer = fs.readFileSync(filePath);
      const sprite = decodeFloorPng(pngBuffer);
      sprites.push(sprite);
    }

    console.log(`[AssetLoader] ✅ Loaded ${sprites.length} floor tile patterns from floors/`);
    return { sprites };
  } catch (err) {
    console.error(
      `[AssetLoader] ❌ Error loading floor tiles: ${err instanceof Error ? err.message : err}`,
    );
    return null;
  }
}

/**
 * Send floor tiles to webview
 */
export function sendFloorTilesToWebview(
  webview: vscode.Webview,
  floorTiles: LoadedFloorTiles,
): void {
  webview.postMessage({
    type: 'floorTilesLoaded',
    sprites: floorTiles.sprites,
  });
  console.log(`📤 Sent ${floorTiles.sprites.length} floor tile patterns to webview`);
}

// ── Character sprite loading ────────────────────────────────

export interface LoadedCharacterSprites {
  /** Pre-colored characters, each with 7 frames per direction */
  characters: CharacterDirectionSprites[];
}

/**
 * Load character sprites from an external asset (a pack).
 * Scans assets/characters/ for char_N.png files (any N, sorted numerically).
 * Returns null if no characters found.
 */
export async function loadExternalCharacterSprites(
  externalRoot: string,
  problems?: AssetProblems,
): Promise<LoadedCharacterSprites | null> {
  const warn = warnTo(problems);
  try {
    const charDir = path.join(externalRoot, 'assets', 'characters');
    if (!fs.existsSync(charDir)) {
      return null;
    }

    const entries = fs.readdirSync(charDir);
    const charFiles: { index: number; filename: string }[] = [];
    for (const entry of entries) {
      const match = CHARACTER_SHEET_FILE.exec(entry);
      if (match) {
        charFiles.push({ index: parseInt(match[1], 10), filename: entry });
      }
    }

    if (charFiles.length === 0) {
      return null;
    }

    charFiles.sort((a, b) => a.index - b.index);

    const characters: CharacterDirectionSprites[] = [];
    for (const { filename } of charFiles) {
      const filePath = path.join(charDir, filename);
      const resolvedFile = path.resolve(filePath);
      const resolvedDir = path.resolve(charDir);
      if (!resolvedFile.startsWith(resolvedDir + path.sep) && resolvedFile !== resolvedDir) {
        warn(`Skipping character ${filename}: its path is outside the folder`);
        continue;
      }
      const sheet = readCharacterSheet(filePath, filename, warn);
      if (sheet) characters.push(sheet);
    }

    if (characters.length === 0) {
      return null;
    }

    console.log(
      `[AssetLoader] ✅ Loaded ${characters.length} external character sprites from ${externalRoot}`,
    );
    return { characters };
  } catch (err) {
    console.error(
      `[AssetLoader] ❌ Error loading external character sprites: ${err instanceof Error ? err.message : err}`,
    );
    problems?.(`Error reading its characters: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Read one character sheet: the one reading of a `char_N.png`, for a pack's
 * characters and a single linked image alike. Null when it cannot be read.
 */
function readCharacterSheet(
  filePath: string,
  filename: string,
  warn: (problem: string) => void,
): CharacterDirectionSprites | null {
  try {
    const pngBuffer = fs.readFileSync(filePath);
    const size = pngSize(pngBuffer);
    if (!size) {
      warn(`Character ${filename} is not a PNG`);
      return null;
    }
    if (
      size.height !== CHAR_SHEET_HEIGHT ||
      (size.width !== CHAR_SHEET_WIDTH && size.width !== LEGACY_SHEET_W)
    ) {
      // Reported, still worn as today: dropping it would renumber the characters after it.
      warn(
        `Character ${filename} is ${size.width}×${size.height}; a character sheet is ${CHAR_SHEET_WIDTH}×${CHAR_SHEET_HEIGHT}`,
      );
    }
    return decodeCharacterPng(pngBuffer);
  } catch (err) {
    warn(`Error loading character ${filename}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** Load one character sheet linked on its own (a `char_N.png`), read and reported as a pack's. */
export async function loadCharacterImage(
  file: string,
  problems?: AssetProblems,
): Promise<LoadedCharacterSprites | null> {
  const sheet = readCharacterSheet(file, path.basename(file), warnTo(problems));
  return sheet ? { characters: [sheet] } : null;
}

/**
 * Send character sprites to webview
 */
export function sendCharacterSpritesToWebview(
  webview: vscode.Webview,
  charSprites: LoadedCharacterSprites,
): void {
  webview.postMessage(characterSpritesMessage(charSprites));
  console.log(`📤 Sent ${charSprites.characters.length} character sprites to webview`);
}

/**
 * Send loaded assets to webview
 */
export function sendAssetsToWebview(webview: vscode.Webview, assets: LoadedAssets): void {
  if (!assets) {
    console.log('[AssetLoader] ⚠️  No assets to send');
    return;
  }

  console.log('[AssetLoader] Converting sprites Map to object...');
  const message = furnitureAssetsMessage(assets);

  console.log(
    `[AssetLoader] Posting furnitureAssetsLoaded message with ${assets.catalog.length} assets`,
  );
  webview.postMessage(message);

  console.log(`📤 Sent ${assets.catalog.length} furniture assets to webview`);
}

// ── Pet sprite loading ──────────────────────────────────────

export interface LoadedPetSprites {
  /** Decoded pet spritesheets, one per pet, sorted by manifest directory name. */
  pets: PetSpriteFrames[];
  /** Manifest data parallel-indexed to `pets`. Names are broadcast to the webview. */
  manifests: PetManifest[];
}

/**
 * Merge two sets of loaded pet sprites (e.g., bundled + external).
 * External pets are appended after bundled; webview maps by `petType` (array index).
 */
export function mergePetSprites(a: LoadedPetSprites, b: LoadedPetSprites): LoadedPetSprites {
  return {
    pets: [...a.pets, ...b.pets],
    manifests: [...a.manifests, ...b.manifests],
  };
}

/**
 * Load bundled pet sprites from `<assetsRoot>/assets/pets/<id>/{manifest.json,pet.png}`.
 *
 * Each subdirectory MUST contain BOTH `manifest.json` and `pet.png`. Subdirectories
 * are sorted alphabetically for deterministic broadcast order. Returns `null` when
 * the directory is missing or no valid pets were loaded.
 */
export async function loadPetSprites(assetsRoot: string): Promise<LoadedPetSprites | null> {
  try {
    const petDir = path.join(assetsRoot, 'assets', 'pets');
    if (!fs.existsSync(petDir)) {
      return null;
    }

    const entries = fs.readdirSync(petDir);
    const petDirs: string[] = [];
    for (const entry of entries) {
      const entryPath = path.join(petDir, entry);
      try {
        if (fs.statSync(entryPath).isDirectory()) {
          petDirs.push(entry);
        }
      } catch {
        // unreadable entry — skip silently
      }
    }
    petDirs.sort();
    if (petDirs.length === 0) {
      return null;
    }

    const pets: PetSpriteFrames[] = [];
    const manifests: PetManifest[] = [];
    const resolvedDir = path.resolve(petDir);

    for (const dirName of petDirs) {
      const subDir = path.join(petDir, dirName);
      const resolvedSub = path.resolve(subDir);
      if (!resolvedSub.startsWith(resolvedDir + path.sep)) {
        console.warn(`  [AssetLoader] Skipping pet with path outside directory: ${dirName}`);
        continue;
      }

      const manifestPath = path.join(subDir, 'manifest.json');
      const pngPath = path.join(subDir, 'pet.png');
      if (!fs.existsSync(manifestPath) || !fs.existsSync(pngPath)) {
        console.warn(`  [AssetLoader] Skipping pet ${dirName}: missing manifest.json or pet.png`);
        continue;
      }

      try {
        const manifestRaw = fs.readFileSync(manifestPath, 'utf-8');
        const manifestData = JSON.parse(manifestRaw) as Partial<PetManifest>;
        if (!manifestData.id || !manifestData.name) {
          console.warn(`  [AssetLoader] Skipping pet ${dirName}: manifest missing id or name`);
          continue;
        }

        const stat = fs.statSync(pngPath);
        if (stat.size > MAX_PET_PNG_SIZE) {
          console.warn(
            `[AssetLoader] ⚠️  Skipping oversized pet ${dirName}: ${stat.size} bytes (max ${MAX_PET_PNG_SIZE})`,
          );
          continue;
        }

        const pngBuffer = fs.readFileSync(pngPath);
        pets.push(decodePetPng(pngBuffer));
        manifests.push({ id: manifestData.id, name: manifestData.name });
      } catch (err) {
        console.warn(
          `[AssetLoader] ⚠️  Error loading pet ${dirName}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    if (pets.length === 0) {
      return null;
    }

    console.log(`[AssetLoader] ✅ Loaded ${pets.length} pet sprites`);
    return { pets, manifests };
  } catch (err) {
    console.error(
      `[AssetLoader] ❌ Error loading pet sprites: ${err instanceof Error ? err.message : err}`,
    );
    return null;
  }
}

/**
 * Load pet sprites from an external asset (a pack).
 *
 * Same scanning rules as {@link loadPetSprites}, against `<externalRoot>/assets/pets/`.
 * Returns `null` when the directory is missing or no valid pets were loaded.
 */
export async function loadExternalPetSprites(
  externalRoot: string,
  problems?: AssetProblems,
): Promise<LoadedPetSprites | null> {
  const warn = warnTo(problems);
  try {
    const petDir = path.join(externalRoot, 'assets', 'pets');
    if (!fs.existsSync(petDir)) {
      return null;
    }

    const entries = fs.readdirSync(petDir);
    const petDirs: string[] = [];
    for (const entry of entries) {
      const entryPath = path.join(petDir, entry);
      try {
        if (fs.statSync(entryPath).isDirectory()) {
          petDirs.push(entry);
        }
      } catch {
        // unreadable entry — skip silently
      }
    }
    petDirs.sort();
    if (petDirs.length === 0) {
      return null;
    }

    const pets: PetSpriteFrames[] = [];
    const manifests: PetManifest[] = [];
    const resolvedDir = path.resolve(petDir);

    for (const dirName of petDirs) {
      const subDir = path.join(petDir, dirName);
      const resolvedSub = path.resolve(subDir);
      if (!resolvedSub.startsWith(resolvedDir + path.sep)) {
        warn(`Skipping pet ${dirName}: its path is outside the folder`);
        continue;
      }

      const manifestPath = path.join(subDir, 'manifest.json');
      const pngPath = path.join(subDir, 'pet.png');
      if (!fs.existsSync(manifestPath) || !fs.existsSync(pngPath)) {
        warn(`Skipping pet ${dirName}: missing manifest.json or pet.png`);
        continue;
      }

      try {
        const manifestRaw = fs.readFileSync(manifestPath, 'utf-8');
        const manifestData = JSON.parse(manifestRaw) as Partial<PetManifest>;
        if (!manifestData.id || !manifestData.name) {
          warn(`Skipping pet ${dirName}: its manifest is missing id or name`);
          continue;
        }

        const sheet = readPetSheet(pngPath, dirName, warn);
        if (!sheet) continue;
        pets.push(sheet);
        manifests.push({ id: manifestData.id, name: manifestData.name });
      } catch (err) {
        warn(`Error loading pet ${dirName}: ${err instanceof Error ? err.message : err}`);
      }
    }

    if (pets.length === 0) {
      return null;
    }

    console.log(`[AssetLoader] ✅ Loaded ${pets.length} external pet sprites from ${externalRoot}`);
    return { pets, manifests };
  } catch (err) {
    console.error(
      `[AssetLoader] ❌ Error loading external pet sprites: ${err instanceof Error ? err.message : err}`,
    );
    problems?.(`Error reading its pets: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Read one pet's sheet (its pet.png): the one reading of a pet sheet, for a
 * pack's pets and a single linked image alike. Null when it is skipped.
 */
function readPetSheet(
  pngPath: string,
  label: string,
  warn: (problem: string) => void,
): PetSpriteFrames | null {
  const stat = fs.statSync(pngPath);
  if (stat.size > MAX_PET_PNG_SIZE) {
    warn(`Skipping pet ${label}: pet.png is ${stat.size} bytes (max ${MAX_PET_PNG_SIZE})`);
    return null;
  }
  const pngBuffer = fs.readFileSync(pngPath);
  const size = pngSize(pngBuffer);
  if (!size) {
    warn(`Skipping pet ${label}: pet.png is not a PNG`);
    return null;
  }
  if (size.width !== PET_IMAGE_WIDTH || size.height !== PET_IMAGE_HEIGHT) {
    warn(
      `Pet ${label}: pet.png is ${size.width}×${size.height}; a pet sheet is ${PET_IMAGE_WIDTH}×${PET_IMAGE_HEIGHT}`,
    );
  }
  return decodePetPng(pngBuffer);
}

/**
 * Load one pet linked on its own: its `pet.png`. Its id and name come from a
 * manifest.json beside it (`{ id, name }`, as in a pack's pet folder) where it
 * names them, else from the folder the image is in.
 */
export async function loadPetImage(
  file: string,
  problems?: AssetProblems,
): Promise<LoadedPetSprites | null> {
  const warn = warnTo(problems);
  const folderName = path.basename(path.dirname(file));
  let manifest: PetManifest = { id: folderName, name: folderName };
  const manifestPath = path.join(path.dirname(file), 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as Partial<PetManifest>;
      if (typeof data.id === 'string' && data.id && typeof data.name === 'string' && data.name) {
        manifest = { id: data.id, name: data.name };
      } else {
        warn(
          `Pet ${folderName}: the manifest beside pet.png is missing id or name; named ${folderName}`,
        );
      }
    } catch (err) {
      warn(
        `Pet ${folderName}: the manifest beside pet.png does not parse (${err instanceof Error ? err.message : err}); named ${folderName}`,
      );
    }
  }
  try {
    const sheet = readPetSheet(file, folderName, warn);
    return sheet ? { pets: [sheet], manifests: [manifest] } : null;
  } catch (err) {
    warn(`Error loading pet ${folderName}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/** Send pet sprites to webview (the wire format: assetMessages.ts `petSpritesMessage`). */
export function sendPetSpritesToWebview(
  webview: vscode.Webview,
  petSprites: LoadedPetSprites,
): void {
  webview.postMessage(petSpritesMessage(petSprites));
  console.log(`📤 Sent ${petSprites.pets.length} pet sprites to webview`);
}
