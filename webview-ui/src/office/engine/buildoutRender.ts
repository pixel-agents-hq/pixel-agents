import { UNCOLORED } from '../../constants.js';
import { getColorizedFloorSprite, hasFloorSprites } from '../floorTiles.js';
import { layoutToFurnitureInstances } from '../layout/layoutSerializer.js';
import type { FurnitureInstance, OfficeLayout } from '../types.js';
import { TILE_SIZE } from '../types.js';
import { getWallInstances, hasWallSprites } from '../wallTiles.js';
import type { BuildoutRender } from './buildout.js';
import { renderMatrixSprite } from './matrixEffect.js';

/** A sprite dissolving in matrix rain (a Buildout's removal), z-sorted with the scene. */
export interface DissolvingSprite {
  instance: FurnitureInstance;
  timer: number;
  seeds: readonly number[];
}

/** Draw a Buildout's floor tiles erased to void, dissolving (above the floor layer). */
export function renderFloorDissolves(
  ctx: CanvasRenderingContext2D,
  buildout: BuildoutRender,
  offsetX: number,
  offsetY: number,
  zoom: number,
): void {
  if (!hasFloorSprites()) return;
  const s = TILE_SIZE * zoom;
  const { before } = buildout;
  for (const d of buildout.dissolving) {
    if (d.kind !== 'floor') continue;
    const i = d.row * before.cols + d.col;
    const sprite = getColorizedFloorSprite(before.tiles[i], before.tileColors?.[i] ?? UNCOLORED);
    renderMatrixSprite(ctx, sprite, offsetX + d.col * s, offsetY + d.row * s, zoom, {
      kind: 'despawn',
      timer: d.timer,
      seeds: d.seeds,
    });
  }
}

interface BeforeSprites {
  /** The old walls by "col,row" (made the first time one dissolves). */
  walls: Map<string, FurnitureInstance> | null;
  /** The old furniture by uid. */
  furniture: Map<string, FurnitureInstance>;
}

/** The old layout as drawn, made once per Buildout: z order as the whole layout
 *  gives it (a monitor in front of its desk), mirrored sprites flipped for the rain. */
const beforeSprites = new WeakMap<OfficeLayout, BeforeSprites>();

function spritesOf(buildout: BuildoutRender): BeforeSprites {
  const { before, beforeTileMap } = buildout;
  let cached = beforeSprites.get(before);
  if (!cached) {
    const furniture = new Map<string, FurnitureInstance>();
    for (const f of layoutToFurnitureInstances(before.furniture)) {
      if (!f.uid) continue;
      furniture.set(
        f.uid,
        f.mirrored ? { ...f, mirrored: false, sprite: f.sprite.map((r) => [...r].reverse()) } : f,
      );
    }
    cached = { walls: null, furniture };
    beforeSprites.set(before, cached);
  }
  if (!cached.walls && hasWallSprites() && buildout.dissolving.some((d) => d.kind === 'wall')) {
    cached.walls = new Map();
    for (const w of getWallInstances(
      beforeTileMap,
      before.tileColors,
      before.cols,
      before.wallSets,
    )) {
      // A wall instance stands on its tile: x = col * TILE_SIZE, zY = (row + 1) * TILE_SIZE.
      cached.walls.set(`${w.x / TILE_SIZE},${w.zY / TILE_SIZE - 1}`, w);
    }
  }
  return cached;
}

/** A Buildout's removed walls and furniture as sprites to dissolve. */
export function buildoutSceneDissolves(buildout: BuildoutRender): DissolvingSprite[] {
  const out: DissolvingSprite[] = [];
  const sprites = spritesOf(buildout);
  for (const d of buildout.dissolving) {
    const instance =
      d.kind === 'wall'
        ? sprites.walls?.get(`${d.col},${d.row}`)
        : d.kind === 'furniture'
          ? sprites.furniture.get(d.item.uid)
          : undefined;
    if (instance) out.push({ instance, timer: d.timer, seeds: d.seeds });
  }
  return out;
}
