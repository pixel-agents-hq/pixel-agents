/**
 * The agent label preview's workstation: a chair, a desk and a PC from the
 * office's own furniture catalogue, laid out as a tiny layout and read back
 * through the office's own rules — the seat from `layoutToSeats`, its pairing
 * with the PC from `pairWorkstations`, the pieces' positions and depth from
 * `layoutToFurnitureInstances` — so the sample sits where, and is drawn as,
 * an agent at that workstation in the office would be.
 *
 * The pairing is the office's front-facing seat at a back-facing PC
 * (workstations.ts: a seat facing down works at a PC whose back we see): the
 * desk and the PC stand in front of the character, below its face, so the
 * face and the label over the head stay clear of them. Pure apart from
 * reading the catalogue the office loaded.
 */

import { pairWorkstations } from '../../../../core/src/layout/workstations.js';
import {
  LABEL_PREVIEW_CHAIR_TYPE,
  LABEL_PREVIEW_DESK_TYPE,
  LABEL_PREVIEW_PC_TYPE,
} from '../../constants.js';
import {
  activeCatalog,
  getAnimationFrames,
  getCatalogEntry,
  getStateVariant,
} from '../../office/layout/furnitureCatalog.js';
import { layoutToFurnitureInstances, layoutToSeats } from '../../office/layout/layoutSerializer.js';
import type { Direction, FurnitureInstance, PlacedFurniture } from '../../office/types.js';
import { TILE_SIZE } from '../../office/types.js';

/** The pieces, in tiles: the chair's seat (its second row) on the desk's back
 *  row (a background row, open to the chair), the PC on the desk in line with
 *  the seat, its front row the desk tile straight ahead of it. */
const CHAIR: PlacedFurniture = {
  uid: 'preview-chair',
  type: LABEL_PREVIEW_CHAIR_TYPE,
  col: 1,
  row: 0,
};
const DESK: PlacedFurniture = {
  uid: 'preview-desk',
  type: LABEL_PREVIEW_DESK_TYPE,
  col: 0,
  row: 1,
};
const PC: PlacedFurniture = { uid: 'preview-pc', type: LABEL_PREVIEW_PC_TYPE, col: 1, row: 1 };
const PIECES = [CHAIR, DESK, PC];

/** The state a workstation shows while its agent works (the PC's declared "on"). */
const WORKING_STATE = 'on';

export interface LabelPreviewScene {
  /** The pieces as the office draws them: sprite, top-left in sprite px, depth. */
  furniture: FurnitureInstance[];
  /** Where the character sits: its anchor (the seat tile's centre, sprite px)
   *  and the way it faces. */
  seat: { x: number; y: number; dir: Direction };
}

/**
 * The workstation the samples sit at, the PC showing what the office would
 * show (`working`: the agent at it is active, so the PC is on where its art has
 * an "on" state in this orientation, at animation frame `frame`), or null when
 * the catalogue lacks one of its pieces (not loaded yet, or an external asset
 * set without them) or the office would not pair them: the sample is then the
 * character alone.
 */
export function labelPreviewScene(working: boolean, frame: number): LabelPreviewScene | null {
  if (PIECES.some((piece) => !getCatalogEntry(piece.type))) return null;
  const seats = layoutToSeats(PIECES);
  const pairs = pairWorkstations(activeCatalog(), seats, PIECES);
  const seatUid = [...pairs].find(([, pieceUid]) => pieceUid === PC.uid)?.[0];
  const seat = seatUid === undefined ? undefined : seats.get(seatUid);
  if (!seat) return null;

  let pcType = PC.type;
  const on = working ? getStateVariant(PC.type, WORKING_STATE) : null;
  if (on) {
    const frames = getAnimationFrames(on);
    pcType = frames && frames.length > 1 ? frames[frame % frames.length] : on;
  }
  const placed = PIECES.map((piece) => (piece === PC ? { ...piece, type: pcType } : piece));
  return {
    furniture: layoutToFurnitureInstances(placed),
    seat: {
      x: seat.seatCol * TILE_SIZE + TILE_SIZE / 2,
      y: seat.seatRow * TILE_SIZE + TILE_SIZE / 2,
      dir: seat.facingDir,
    },
  };
}

/** How many animation frames the working PC has (1 where it does not animate,
 *  or shows no "on" art), so the preview ticks only when there is something to step. */
export function labelPreviewPcFrames(): number {
  const on = getStateVariant(PC.type, WORKING_STATE);
  return (on && getAnimationFrames(on)?.length) || 1;
}

/**
 * Which of the office's `count` characters the preview's samples wear, for a
 * draw `pick` in [0, 1): any of them, not always the first. The draw is kept
 * while the page is open, so a cast that grows or shrinks moves the pick only
 * as far as it must.
 */
export function labelPreviewCharacter(pick: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.floor(pick * count)));
}
