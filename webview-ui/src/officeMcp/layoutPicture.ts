/**
 * A picture of the office for the Pixel Office MCP's picture_layout: the
 * server asks (`layoutPictureRequest`), this office draws the room with its own
 * renderer into a canvas of its own — the office as shown, characters and pets
 * included, no hover, selection or editor overlays — and answers with a PNG
 * (`layoutPicture`). The server never draws a layout: one renderer, the office's.
 */

import type { LayoutPictureRequest, TileRect } from '../../../core/src/messages.js';
import {
  LAYOUT_PICTURE_BACKGROUND,
  LAYOUT_PICTURE_GRID_FONT_PX,
  LAYOUT_PICTURE_GRID_LINE_COLOR,
  LAYOUT_PICTURE_GRID_MARGIN_PX,
  LAYOUT_PICTURE_GRID_TEXT_COLOR,
  LAYOUT_PICTURE_MAX_PX,
  LAYOUT_PICTURE_MAX_ZOOM,
} from '../constants.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { renderFrame } from '../office/engine/renderer.js';
import { TILE_SIZE } from '../office/types.js';

/** Tiles drawn above the crop's top row: walls and tall furniture rise past their tile. */
const HEADROOM_TILES = 1;
/** Below this many pixels a tile is too small for its own number: every fifth is numbered. */
const NUMBER_EVERY_TILE_FROM_PX = 24;
const SPARSE_NUMBER_STEP = 5;

/** The tiles to draw: the request's crop, kept inside the grid; the whole grid without one. */
function cropOf(os: OfficeState, area: TileRect | undefined): TileRect | null {
  const { cols, rows } = os.shownLayout();
  if (!area) return { col: 0, row: 0, cols, rows };
  const col = Math.max(0, area.col);
  const row = Math.max(0, area.row);
  const endCol = Math.min(cols, area.col + area.cols);
  const endRow = Math.min(rows, area.row + area.rows);
  return endCol > col && endRow > row ? { col, row, cols: endCol - col, rows: endRow - row } : null;
}

/** The office drawn as a PNG (base64, no data: prefix). Throws when it can't be drawn. */
export function drawLayoutPicture(os: OfficeState, request: LayoutPictureRequest): string {
  const crop = cropOf(os, request.area);
  if (!crop) throw new Error('The crop lies outside the office grid.');
  const margin = request.grid ? LAYOUT_PICTURE_GRID_MARGIN_PX : 0;
  const tilesHigh = crop.rows + HEADROOM_TILES;
  const zoom = Math.max(
    1,
    Math.min(
      LAYOUT_PICTURE_MAX_ZOOM,
      Math.floor((LAYOUT_PICTURE_MAX_PX - margin) / (Math.max(crop.cols, tilesHigh) * TILE_SIZE)),
    ),
  );
  const tilePx = TILE_SIZE * zoom;
  const headroom = HEADROOM_TILES * tilePx;
  const sceneW = crop.cols * tilePx;
  const sceneH = headroom + crop.rows * tilePx;

  // The office as shown, drawn so the crop's top-left tile lands at (0, headroom).
  const scene = document.createElement('canvas');
  scene.width = sceneW;
  scene.height = sceneH;
  const sceneCtx = scene.getContext('2d');
  if (!sceneCtx) throw new Error('This office cannot draw off screen.');
  sceneCtx.imageSmoothingEnabled = false;
  const layout = os.shownLayout();
  const mapW = layout.cols * tilePx;
  const mapH = layout.rows * tilePx;
  renderFrame(sceneCtx, {
    canvasWidth: sceneW,
    canvasHeight: sceneH,
    zoom,
    // renderFrame centres the map, then pans: undo the centring, then shift to the crop.
    panX: -crop.col * tilePx - Math.floor((sceneW - mapW) / 2),
    panY: headroom - crop.row * tilePx - Math.floor((sceneH - mapH) / 2),
    layout,
    tileMap: os.shownTileMap(),
    furniture: os.furniture,
    characters: os.getCharacters(),
    pets: os.pets,
  });

  const out = document.createElement('canvas');
  out.width = margin + sceneW;
  out.height = margin + sceneH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('This office cannot draw off screen.');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = LAYOUT_PICTURE_BACKGROUND;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(scene, margin, margin);
  if (request.grid) drawGrid(ctx, crop, margin, margin + headroom, tilePx);
  return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

/** Tile lines over the crop, and its column numbers above it and row numbers left of it. */
function drawGrid(
  ctx: CanvasRenderingContext2D,
  crop: TileRect,
  margin: number,
  top: number,
  tilePx: number,
): void {
  const left = margin;
  ctx.fillStyle = LAYOUT_PICTURE_GRID_LINE_COLOR;
  for (let c = 0; c <= crop.cols; c++) ctx.fillRect(left + c * tilePx, top, 1, crop.rows * tilePx);
  for (let r = 0; r <= crop.rows; r++) ctx.fillRect(left, top + r * tilePx, crop.cols * tilePx, 1);

  const step = tilePx >= NUMBER_EVERY_TILE_FROM_PX ? 1 : SPARSE_NUMBER_STEP;
  ctx.fillStyle = LAYOUT_PICTURE_GRID_TEXT_COLOR;
  ctx.font = `${LAYOUT_PICTURE_GRID_FONT_PX}px 'FS Pixel Sans'`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (let c = 0; c < crop.cols; c++) {
    const col = crop.col + c;
    if (col % step === 0) ctx.fillText(String(col), left + c * tilePx + tilePx / 2, margin / 2);
  }
  ctx.textAlign = 'right';
  for (let r = 0; r < crop.rows; r++) {
    const row = crop.row + r;
    if (row % step === 0) ctx.fillText(String(row), left - 2, top + r * tilePx + tilePx / 2);
  }
}
