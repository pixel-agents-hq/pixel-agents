/**
 * The furniture loader: a pack's `assets/furniture/` folders, or one
 * furniture's folder on its own, each read through ONE reading of a furniture
 * manifest (`readFurnitureItem`: its manifest.json, `withInteractive`, its
 * images) into a catalogue and SpriteData. Also the loaders' shared reporting
 * (`AssetProblems`, `warnTo`) and `pngSize`. Re-exported from assetLoader.ts.
 */

import * as fs from 'fs';
import * as path from 'path';

import type {
  FurnitureAsset,
  FurnitureManifest,
  InheritedProps,
  ManifestGroup,
} from '../../core/src/assets/manifestUtils.js';
import { flattenManifest } from '../../core/src/assets/manifestUtils.js';
import { pngToSpriteData } from '../../core/src/assets/pngDecoder.js';
import { withInteractive } from '../../core/src/furniture/interactive.js';

export interface LoadedAssets {
  catalog: FurnitureAsset[];
  sprites: Map<string, string[][]>; // assetId -> SpriteData
}

/**
 * Where a loader tells what it found wrong in an external asset (a manifest
 * that does not validate, a dropped interactive block, an image of the wrong
 * size). Every problem is still logged as before; an external asset's load
 * also keeps it for the entry's report (externalAssets.ts).
 */
export type AssetProblems = (problem: string) => void;

/** The loader's warning: logged, and told to `problems` when given. */
export function warnTo(problems: AssetProblems | undefined): (problem: string) => void {
  return (problem) => {
    console.warn(`  [AssetLoader] ⚠️  ${problem}`);
    problems?.(problem);
  };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Byte offsets of the IHDR chunk's type, width and height in a PNG. */
const PNG_IHDR_TYPE_AT = 12;
const PNG_WIDTH_AT = 16;
const PNG_HEIGHT_AT = 20;

/** A PNG's size from its header, or null when the bytes are not a PNG. */
export function pngSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < PNG_HEIGHT_AT + 4) return null;
  if (!buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return null;
  if (buffer.toString('ascii', PNG_IHDR_TYPE_AT, PNG_WIDTH_AT) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(PNG_WIDTH_AT), height: buffer.readUInt32BE(PNG_HEIGHT_AT) };
}

export function mergeLoadedAssets(a: LoadedAssets, b: LoadedAssets): LoadedAssets {
  const bIds = new Set(b.catalog.map((item) => item.id));
  const dedupedA = a.catalog.filter((item) => !bIds.has(item.id));
  return {
    catalog: [...dedupedA, ...b.catalog],
    sprites: new Map([...a.sprites, ...b.sprites]),
  };
}

/**
 * Load furniture assets from per-folder manifests. What is wrong with a folder
 * is logged and told to `problems` (an external asset's report).
 */
export async function loadFurnitureAssets(
  workspaceRoot: string,
  problems?: AssetProblems,
): Promise<LoadedAssets | null> {
  const warn = warnTo(problems);
  try {
    console.log(`[AssetLoader] workspaceRoot received: "${workspaceRoot}"`);
    const furnitureDir = path.join(workspaceRoot, 'assets', 'furniture');
    console.log(`[AssetLoader] Scanning furniture directory: ${furnitureDir}`);

    if (!fs.existsSync(furnitureDir)) {
      console.log('ℹ️  No furniture directory found at:', furnitureDir);
      return null;
    }

    const entries = fs.readdirSync(furnitureDir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());

    if (dirs.length === 0) {
      console.log('ℹ️  No furniture subdirectories found');
      return null;
    }

    console.log(`📦 Found ${dirs.length} furniture folders`);

    const catalog: FurnitureAsset[] = [];
    const sprites = new Map<string, string[][]>();

    for (const dir of dirs) {
      const itemDir = path.join(furnitureDir, dir.name);
      if (!fs.existsSync(path.join(itemDir, 'manifest.json'))) {
        warn(`No manifest.json in ${dir.name}`);
        continue;
      }
      readFurnitureItem(itemDir, dir.name, problems, { catalog, sprites });
    }

    console.log(`  ✓ Loaded ${sprites.size} / ${catalog.length} assets`);
    console.log(`[AssetLoader] ✅ Successfully loaded ${sprites.size} furniture sprites`);

    return { catalog, sprites };
  } catch (err) {
    console.error(
      `[AssetLoader] ❌ Error loading furniture assets: ${err instanceof Error ? err.message : err}`,
    );
    problems?.(`Error reading its furniture: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Read one furniture's folder (its manifest.json and images) into `into`: the
 * one reading of a furniture manifest, for a pack's furniture and a single
 * linked furniture alike. `label` names the folder in what is reported;
 * every problem is logged and told to `problems`.
 */
function readFurnitureItem(
  itemDir: string,
  label: string,
  problems: AssetProblems | undefined,
  into: LoadedAssets,
): void {
  const warn = warnTo(problems);
  const manifestPath = path.join(itemDir, 'manifest.json');
  try {
    const manifestContent = fs.readFileSync(manifestPath, 'utf-8');
    const manifest = JSON.parse(manifestContent) as FurnitureManifest;

    // Build the inherited props from the root manifest
    const inherited: InheritedProps = {
      groupId: manifest.id,
      name: manifest.name,
      category: manifest.category,
      canPlaceOnWalls: manifest.canPlaceOnWalls,
      canPlaceOnSurfaces: manifest.canPlaceOnSurfaces,
      backgroundTiles: manifest.backgroundTiles,
    };

    let assets: FurnitureAsset[];

    if (manifest.type === 'asset') {
      // Single asset manifest (no groups) — file defaults to {id}.png
      assets = [
        {
          id: manifest.id,
          name: manifest.name,
          label: manifest.name,
          category: manifest.category,
          file: manifest.file ?? `${manifest.id}.png`,
          width: manifest.width!,
          height: manifest.height!,
          footprintW: manifest.footprintW!,
          footprintH: manifest.footprintH!,
          isDesk: manifest.category === 'desks',
          canPlaceOnWalls: manifest.canPlaceOnWalls,
          canPlaceOnSurfaces: manifest.canPlaceOnSurfaces,
          backgroundTiles: manifest.backgroundTiles,
          groupId: manifest.id,
        },
      ];
    } else {
      // Group manifest — flatten recursively
      if (manifest.rotationScheme) {
        inherited.rotationScheme = manifest.rotationScheme;
      }
      const rootGroup: ManifestGroup = {
        type: 'group',
        groupType: manifest.groupType as 'rotation' | 'state' | 'animation',
        rotationScheme: manifest.rotationScheme,
        members: manifest.members!,
      };
      assets = flattenManifest(rootGroup, inherited);
    }
    assets = withInteractive(manifest.interactive, assets, label, (message) => {
      console.warn(message);
      problems?.(message);
    });

    // Load PNGs for each asset
    for (const asset of assets) {
      try {
        const assetPath = path.join(itemDir, asset.file);
        const resolvedAsset = path.resolve(assetPath);
        const resolvedDir = path.resolve(itemDir);
        if (!resolvedAsset.startsWith(resolvedDir + path.sep) && resolvedAsset !== resolvedDir) {
          warn(`Skipping ${asset.file} in ${label}: its path is outside the folder`);
          continue;
        }
        if (!fs.existsSync(assetPath)) {
          warn(`Image not found: ${asset.file} in ${label}`);
          continue;
        }

        const pngBuffer = fs.readFileSync(assetPath);
        const size = pngSize(pngBuffer);
        if (!size) {
          warn(`${asset.file} in ${label} is not a PNG`);
          continue;
        }
        if (size.width !== asset.width || size.height !== asset.height) {
          warn(
            `${asset.file} in ${label} is ${size.width}×${size.height}; its manifest says ${asset.width}×${asset.height}`,
          );
        }
        const spriteData = pngToSpriteData(pngBuffer, asset.width, asset.height);
        into.sprites.set(asset.id, spriteData);
      } catch (err) {
        warn(`Error loading ${asset.id}: ${err instanceof Error ? err.message : err}`);
      }
    }

    into.catalog.push(...assets);
  } catch (err) {
    warn(`Error reading ${label}: ${err instanceof Error ? err.message : err}`);
  }
}

/**
 * Load one furniture linked on its own: a folder holding its manifest.json and
 * images, with no pack around it. Read and reported as a pack's furniture is.
 */
export async function loadFurnitureFolder(
  folder: string,
  problems?: AssetProblems,
): Promise<LoadedAssets | null> {
  const warn = warnTo(problems);
  const label = path.basename(folder);
  if (!fs.existsSync(path.join(folder, 'manifest.json'))) {
    warn(`No manifest.json in ${label}`);
    return null;
  }
  const loaded: LoadedAssets = { catalog: [], sprites: new Map() };
  readFurnitureItem(folder, label, problems, loaded);
  return loaded.catalog.length > 0 ? loaded : null;
}
