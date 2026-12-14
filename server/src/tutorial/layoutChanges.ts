/**
 * What the user changed in the layout, in a few counts the Guide can talk
 * about: the tutorial's "make the office yours" quest says what was done there
 * (tutorial.ts `whatTheUserDid`). Pure: two stored layouts in, a summary out.
 */

/** A stored layout, as layout.json holds it (only the parts read here). */
type StoredLayout = Record<string, unknown> | null | undefined;

interface Piece {
  uid: string;
  type: string;
  col: number;
  row: number;
  color?: unknown;
}

/** What changed between two saved layouts; only what did change is present. */
export interface LayoutChanges {
  /** The grid grew or shrank. */
  grid?: { from: string; to: string };
  /** Furniture placed, by type, with how many of each. */
  furnitureAdded?: Record<string, number>;
  /** Furniture taken away, by type. */
  furnitureRemoved?: Record<string, number>;
  /** Pieces moved to another tile. */
  furnitureMoved?: number;
  /** Pieces left in place with a new colour. */
  furnitureRecoloured?: number;
  /** Floor tiles given another pattern or colour, or newly laid. */
  floorTilesPainted?: number;
  /** Wall tiles built, restyled or taken away. */
  wallTilesChanged?: number;
  /** Tiles erased to nothing. */
  tilesErased?: number;
  /** Areas the layout did not have, by name. */
  areasAdded?: string[];
}

const WALL = 0;
const VOID = 255;

function pieces(layout: StoredLayout): Map<string, Piece> {
  const list = Array.isArray(layout?.furniture) ? (layout.furniture as Piece[]) : [];
  return new Map(list.filter((p) => p && typeof p.uid === 'string').map((p) => [p.uid, p]));
}

function arrayOf(layout: StoredLayout, key: string): unknown[] {
  const value = layout?.[key];
  return Array.isArray(value) ? value : [];
}

function count(into: Record<string, number>, type: string): void {
  into[type] = (into[type] ?? 0) + 1;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function layoutChanges(before: StoredLayout, after: StoredLayout): LayoutChanges {
  const changes: LayoutChanges = {};
  const size = (l: StoredLayout) => `${String(l?.cols ?? 0)}×${String(l?.rows ?? 0)}`;
  const sameGrid = size(before) === size(after);
  if (!sameGrid) changes.grid = { from: size(before), to: size(after) };

  const was = pieces(before);
  const now = pieces(after);
  const added: Record<string, number> = {};
  const removed: Record<string, number> = {};
  let moved = 0;
  let recoloured = 0;
  for (const [uid, piece] of now) {
    const old = was.get(uid);
    if (!old) count(added, piece.type);
    else if (old.col !== piece.col || old.row !== piece.row) moved++;
    else if (!same(old.color, piece.color)) recoloured++;
  }
  for (const [uid, piece] of was) if (!now.has(uid)) count(removed, piece.type);
  if (Object.keys(added).length) changes.furnitureAdded = added;
  if (Object.keys(removed).length) changes.furnitureRemoved = removed;
  // Growing the grid left or up shifts every piece: those are not moves.
  if (moved && sameGrid) changes.furnitureMoved = moved;
  if (recoloured) changes.furnitureRecoloured = recoloured;

  // Tiles are compared one by one only on the same grid.
  if (sameGrid) {
    const [tilesBefore, tilesAfter] = [arrayOf(before, 'tiles'), arrayOf(after, 'tiles')];
    const [colorsBefore, colorsAfter] = [
      arrayOf(before, 'tileColors'),
      arrayOf(after, 'tileColors'),
    ];
    const [setsBefore, setsAfter] = [arrayOf(before, 'wallSets'), arrayOf(after, 'wallSets')];
    let floor = 0;
    let walls = 0;
    let erased = 0;
    for (let i = 0; i < tilesAfter.length; i++) {
      const [a, b] = [tilesBefore[i], tilesAfter[i]];
      const restyled = !same(colorsBefore[i], colorsAfter[i]) || !same(setsBefore[i], setsAfter[i]);
      if (a === b && !restyled) continue;
      if (b === VOID) erased++;
      else if (b === WALL || a === WALL) walls++;
      else floor++;
    }
    if (floor) changes.floorTilesPainted = floor;
    if (walls) changes.wallTilesChanged = walls;
    if (erased) changes.tilesErased = erased;
  }

  const areaNames = (l: StoredLayout) =>
    arrayOf(l, 'areas').flatMap((a) =>
      a && typeof (a as { label?: unknown }).label === 'string'
        ? [(a as { label: string }).label]
        : [],
    );
  const hadAreas = new Set(areaNames(before));
  const newAreas = areaNames(after).filter((name) => !hadAreas.has(name));
  if (newAreas.length) changes.areasAdded = newAreas;
  return changes;
}
