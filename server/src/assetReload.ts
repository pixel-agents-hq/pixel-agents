import {
  loadCarpetTiles,
  loadDefaultLayout,
  loadFloorTiles,
  loadWallTiles,
} from './assetLoader.js';
import type { AssetCache } from './clientMessageHandler.js';
import type { OfficeAssets } from './externalAssets.js';

/**
 * Build the standalone server's in-memory asset cache: the art external
 * assets add to (furniture, characters, pets — loaded by ExternalAssets, the
 * one load both surfaces share) beside the bundled-only floor, wall and carpet
 * tiles and the default layout. Reproduces the wrap/unwrap shape `AssetCache`
 * expects: characters/pets/furniture are wrapper objects, while
 * floor/wall/carpet are the unwrapped sprite arrays.
 */
export async function buildAssetCache(distRoot: string, assets: OfficeAssets): Promise<AssetCache> {
  return {
    characters: assets.characters,
    pets: assets.pets,
    floorTiles: await loadFloorTiles(distRoot).then((t) => t?.sprites ?? null),
    wallTiles: await loadWallTiles(distRoot).then((t) => t?.sets ?? null),
    carpetTiles: await loadCarpetTiles(distRoot).then((t) => t?.sets ?? null),
    furniture: assets.furniture,
    defaultLayout: loadDefaultLayout(distRoot),
  };
}
