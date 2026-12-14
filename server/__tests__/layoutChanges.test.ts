import { describe, expect, it } from 'vitest';

import { layoutChanges } from '../src/tutorial/layoutChanges.js';

/** A 3×1 floor with one desk. */
const base = () => ({
  cols: 3,
  rows: 1,
  tiles: [1, 1, 1],
  tileColors: [null, null, null],
  furniture: [{ uid: 'd', type: 'DESK', col: 0, row: 0 }],
  areas: [] as Array<{ label: string; color: string }>,
});

describe('layoutChanges', () => {
  it('says nothing changed for the same layout', () => {
    expect(layoutChanges(base(), base())).toEqual({});
  });

  it('counts furniture placed, taken, moved and recoloured, by type', () => {
    const before = {
      ...base(),
      furniture: [...base().furniture, { uid: 'c', type: 'CHAIR', col: 1, row: 0 }],
    };
    const after = {
      ...base(),
      furniture: [
        { uid: 'd', type: 'DESK', col: 1, row: 0 },
        { uid: 'p1', type: 'PLANT', col: 2, row: 0 },
        { uid: 'p2', type: 'PLANT', col: 2, row: 0 },
      ],
    };
    expect(layoutChanges(before, after)).toEqual({
      furnitureAdded: { PLANT: 2 },
      furnitureRemoved: { CHAIR: 1 },
      furnitureMoved: 1,
    });
    const recoloured = {
      ...base(),
      furniture: [{ uid: 'd', type: 'DESK', col: 0, row: 0, color: { h: 1, s: 0, b: 0, c: 0 } }],
    };
    expect(layoutChanges(base(), recoloured)).toEqual({ furnitureRecoloured: 1 });
  });

  it('counts floor painted, walls changed and tiles erased, and new Areas', () => {
    const after = {
      ...base(),
      tiles: [2, 0, 255],
      areas: [{ label: 'Studio', color: 'blue' }],
    };
    expect(layoutChanges(base(), after)).toEqual({
      floorTilesPainted: 1,
      wallTilesChanged: 1,
      tilesErased: 1,
      areasAdded: ['Studio'],
    });
    const recoloured = { ...base(), tileColors: [{ h: 1, s: 0, b: 0, c: 0 }, null, null] };
    expect(layoutChanges(base(), recoloured)).toEqual({ floorTilesPainted: 1 });
  });

  it('a grown grid is said as such, its shifted pieces not counted as moves', () => {
    const after = {
      ...base(),
      cols: 4,
      tiles: [255, 1, 1, 1],
      furniture: [{ uid: 'd', type: 'DESK', col: 1, row: 0 }],
    };
    expect(layoutChanges(base(), after)).toEqual({ grid: { from: '3×1', to: '4×1' } });
  });
});
