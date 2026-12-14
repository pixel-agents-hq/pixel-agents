import { describe, expect, it, vi } from 'vitest';

// The tile loaders stand in: the cache's shape is what is under test, not the PNGs.
vi.mock('../src/assetLoader.js', () => ({
  loadFloorTiles: vi.fn((dir: string) => Promise.resolve({ sprites: [[`floor:${dir}`]] })),
  loadWallTiles: vi.fn((dir: string) => Promise.resolve({ sets: [[`wall:${dir}`]] })),
  loadCarpetTiles: vi.fn((dir: string) => Promise.resolve({ sets: [[`carpet:${dir}`]] })),
  loadDefaultLayout: vi.fn((dir: string) => ({ version: 1, marker: dir })),
}));

import { buildAssetCache } from '../src/assetReload.js';
import type { OfficeAssets } from '../src/externalAssets.js';

describe('buildAssetCache', () => {
  const assets = {
    characters: { characters: [] },
    pets: { pets: [], manifests: [] },
    furniture: { catalog: [], sprites: new Map() },
  } as unknown as OfficeAssets;

  it('reproduces the wrap/unwrap asymmetry', async () => {
    const cache = await buildAssetCache('dist', assets);

    // Wrapped: characters/pets/furniture are the loaded art as given.
    expect(cache.characters).toBe(assets.characters);
    expect(cache.pets).toBe(assets.pets);
    expect(cache.furniture).toBe(assets.furniture);
    // Unwrapped: floor/wall/carpet store the inner array, not the wrapper.
    expect(cache.floorTiles).toEqual([['floor:dist']]);
    expect(cache.wallTiles).toEqual([['wall:dist']]);
    expect(cache.carpetTiles).toEqual([['carpet:dist']]);
    expect(cache.defaultLayout).toEqual({ version: 1, marker: 'dist' });
  });
});
