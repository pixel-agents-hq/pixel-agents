import { gridRuns, litBox } from '../../components/ui/pixelGrid.js';
import type { PixelIconName } from '../../components/ui/pixelIcons.js';
import { ICONS } from '../../components/ui/pixelIcons.js';
import {
  BUTTON_ICON_COLOR,
  BUTTON_SHADOW_COLOR,
  DELETE_BUTTON_BG,
  DELETE_BUTTON_HOVER_BG,
  GHOST_BORDER_HOVER_FILL,
  GHOST_BORDER_HOVER_STROKE,
  GHOST_BORDER_STROKE,
  GHOST_INVALID_TINT,
  GHOST_PREVIEW_SPRITE_ALPHA,
  GHOST_PREVIEW_TINT_ALPHA,
  GHOST_VALID_TINT,
  GRID_LINE_COLOR,
  MARQUEE_FILL,
  ROTATE_BUTTON_BG,
  ROTATE_BUTTON_HOVER_BG,
  SECTION_HOVER_FILL,
  SECTION_HOVER_OUTLINE,
  SECTION_OUTLINE_PX_PER_ZOOM,
  SECTION_PICKED_FILL,
  SECTION_PICKED_OUTLINE,
  SELECTION_DASH_PATTERN,
  SELECTION_HIGHLIGHT_COLOR,
  VOID_TILE_DASH_PATTERN,
  VOID_TILE_OUTLINE_COLOR,
} from '../../constants.js';
import type { SelectionButton } from '../editor/editorState.js';
import { getCachedSprite } from '../sprites/spriteCache.js';
import type { SpriteData, TileType as TileTypeVal } from '../types.js';
import { TILE_SIZE, TileType } from '../types.js';
import type {
  ButtonBounds,
  ButtonGeometry,
  ButtonPlacement,
  DeleteButtonBounds,
  RotateButtonBounds,
} from './selectionButtons.js';
import { buttonGeometry, placeSelectionButtons, restingBounds } from './selectionButtons.js';

// The layout editor's overlays, drawn by renderFrame over the office (renderer.ts).

/** @internal */
export function renderGridOverlay(
  ctx: CanvasRenderingContext2D,
  offsetX: number,
  offsetY: number,
  zoom: number,
  cols: number,
  rows: number,
  tileMap?: TileTypeVal[][],
): void {
  const s = TILE_SIZE * zoom;
  ctx.strokeStyle = GRID_LINE_COLOR;
  ctx.lineWidth = 1;
  ctx.beginPath();
  // Vertical lines — offset by 0.5 for crisp 1px lines
  for (let c = 0; c <= cols; c++) {
    const x = offsetX + c * s + 0.5;
    ctx.moveTo(x, offsetY);
    ctx.lineTo(x, offsetY + rows * s);
  }
  // Horizontal lines
  for (let r = 0; r <= rows; r++) {
    const y = offsetY + r * s + 0.5;
    ctx.moveTo(offsetX, y);
    ctx.lineTo(offsetX + cols * s, y);
  }
  ctx.stroke();

  // Draw faint dashed outlines on VOID tiles
  if (tileMap) {
    ctx.save();
    ctx.strokeStyle = VOID_TILE_OUTLINE_COLOR;
    ctx.lineWidth = 1;
    ctx.setLineDash(VOID_TILE_DASH_PATTERN);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (tileMap[r]?.[c] === TileType.VOID) {
          ctx.strokeRect(offsetX + c * s + 0.5, offsetY + r * s + 0.5, s - 1, s - 1);
        }
      }
    }
    ctx.restore();
  }
}

/** Draw faint expansion placeholders 1 tile outside grid bounds (ghost border). */
function renderGhostBorder(
  ctx: CanvasRenderingContext2D,
  offsetX: number,
  offsetY: number,
  zoom: number,
  cols: number,
  rows: number,
  ghostHoverCol: number,
  ghostHoverRow: number,
): void {
  const s = TILE_SIZE * zoom;
  ctx.save();

  // Collect ghost border tiles: one ring around the grid
  const ghostTiles: Array<{ c: number; r: number }> = [];
  // Top and bottom rows
  for (let c = -1; c <= cols; c++) {
    ghostTiles.push({ c, r: -1 });
    ghostTiles.push({ c, r: rows });
  }
  // Left and right columns (excluding corners already added)
  for (let r = 0; r < rows; r++) {
    ghostTiles.push({ c: -1, r });
    ghostTiles.push({ c: cols, r });
  }

  for (const { c, r } of ghostTiles) {
    const x = offsetX + c * s;
    const y = offsetY + r * s;
    const isHovered = c === ghostHoverCol && r === ghostHoverRow;
    if (isHovered) {
      ctx.fillStyle = GHOST_BORDER_HOVER_FILL;
      ctx.fillRect(x, y, s, s);
    }
    ctx.strokeStyle = isHovered ? GHOST_BORDER_HOVER_STROKE : GHOST_BORDER_STROKE;
    ctx.lineWidth = 1;
    ctx.setLineDash(VOID_TILE_DASH_PATTERN);
    ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
  }

  ctx.restore();
}

/**
 * Outline a set of tiles along its border (the edges between a tile in the
 * set and one outside it), over a faint fill. Drawn as filled strips inside
 * the tiles, so every edge lands on whole device pixels.
 */
function renderTileSetOutline(
  ctx: CanvasRenderingContext2D,
  tiles: readonly number[],
  cols: number,
  offsetX: number,
  offsetY: number,
  zoom: number,
  stroke: string,
  fill: string,
): void {
  if (tiles.length === 0) return;
  const s = TILE_SIZE * zoom;
  const w = Math.max(1, Math.round(zoom * SECTION_OUTLINE_PX_PER_ZOOM));
  const inSet = new Set(tiles);
  ctx.save();
  ctx.fillStyle = fill;
  for (const idx of tiles) {
    const c = idx % cols;
    const r = (idx - c) / cols;
    ctx.fillRect(offsetX + c * s, offsetY + r * s, s, s);
  }
  ctx.fillStyle = stroke;
  for (const idx of tiles) {
    const c = idx % cols;
    const r = (idx - c) / cols;
    const x = offsetX + c * s;
    const y = offsetY + r * s;
    if (r === 0 || !inSet.has(idx - cols)) ctx.fillRect(x, y, s, w);
    if (!inSet.has(idx + cols)) ctx.fillRect(x, y + s - w, s, w);
    if (c === 0 || !inSet.has(idx - 1)) ctx.fillRect(x, y, w, s);
    if (c === cols - 1 || !inSet.has(idx + 1)) ctx.fillRect(x + s - w, y, w, s);
  }
  ctx.restore();
}

/** @internal */
export function renderGhostPreview(
  ctx: CanvasRenderingContext2D,
  sprite: SpriteData,
  col: number,
  row: number,
  valid: boolean,
  offsetX: number,
  offsetY: number,
  zoom: number,
  mirrored: boolean = false,
): void {
  const cached = getCachedSprite(sprite, zoom);
  const x = offsetX + col * TILE_SIZE * zoom;
  const y = offsetY + row * TILE_SIZE * zoom;
  ctx.save();
  ctx.globalAlpha = GHOST_PREVIEW_SPRITE_ALPHA;
  if (mirrored) {
    ctx.translate(x + cached.width, y);
    ctx.scale(-1, 1);
    ctx.drawImage(cached, 0, 0);
  } else {
    ctx.drawImage(cached, x, y);
  }
  // Tint overlay — reset transform for correct fill position
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = GHOST_PREVIEW_TINT_ALPHA;
  ctx.fillStyle = valid ? GHOST_VALID_TINT : GHOST_INVALID_TINT;
  ctx.fillRect(x, y, cached.width, cached.height);
  ctx.restore();
}

/** @internal */
export function renderSelectionHighlight(
  ctx: CanvasRenderingContext2D,
  col: number,
  row: number,
  w: number,
  h: number,
  offsetX: number,
  offsetY: number,
  zoom: number,
): void {
  const s = TILE_SIZE * zoom;
  const x = offsetX + col * s;
  const y = offsetY + row * s;
  ctx.save();
  ctx.strokeStyle = SELECTION_HIGHLIGHT_COLOR;
  ctx.lineWidth = 2;
  ctx.setLineDash(SELECTION_DASH_PATTERN);
  ctx.strokeRect(x + 1, y + 1, w * s - 2, h * s - 2);
  ctx.restore();
}

/**
 * One of the selected item's buttons, drawn like the app's own: a square in a
 * solid brand colour with a hard shadow and an 8×8 pixel icon in white, every
 * edge on a whole device pixel, its top-left at (x, y). Hovered it lights up
 * (the brighter colour); pressed it also sinks into its shadow, which halves,
 * as a pressed toolbar button does. The icon is centred by its lit pixels, not
 * its 8×8 box (the × only fills 5×5 of it). Sized in screen pixels, not by
 * zoom, so it stays the toolbar icons' size.
 */
function renderSelectionButton(
  ctx: CanvasRenderingContext2D,
  geometry: ButtonGeometry,
  at: { x: number; y: number },
  colors: { idle: string; lit: string },
  icon: PixelIconName,
  state: 'idle' | 'hover' | 'pressed',
): ButtonBounds {
  const { unit, size, shadow } = geometry;
  const grid = ICONS[icon];
  // Hit-tested where it rests, so sinking never moves it out from under the pointer.
  const bounds = restingBounds(at.x, at.y, geometry);
  const sink = state === 'pressed' ? Math.ceil(shadow / 2) : 0;
  const x = Math.round(at.x) + sink;
  const y = Math.round(at.y) + sink;

  // The lit pixels' box, to centre the glyph rather than its grid.
  const { minX, maxX, minY, maxY } = litBox(grid);
  const left = x + Math.round((size - (maxX - minX + 1) * unit) / 2) - minX * unit;
  const top = y + Math.round((size - (maxY - minY + 1) * unit) / 2) - minY * unit;

  ctx.save();
  ctx.fillStyle = BUTTON_SHADOW_COLOR;
  ctx.fillRect(x + shadow - sink, y + shadow - sink, size, size);
  ctx.fillStyle = state === 'idle' ? colors.idle : colors.lit;
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = BUTTON_ICON_COLOR;
  for (const [ix, iy, w] of gridRuns(grid)) {
    ctx.fillRect(left + ix * unit, top + iy * unit, w * unit, unit);
  }
  ctx.restore();
  return bounds;
}

/** The selected item's buttons (selectionButtons.ts places them), and where
 *  each one rests for the hit test. */
function renderSelectionButtons(
  ctx: CanvasRenderingContext2D,
  placement: ButtonPlacement,
  hovered: SelectionButton | null,
  pressed: SelectionButton | null,
): { deleteButton: DeleteButtonBounds; rotateButton: RotateButtonBounds | null } {
  const stateOf = (b: SelectionButton) =>
    pressed === b ? 'pressed' : hovered === b && pressed === null ? 'hover' : 'idle';
  const geometry = buttonGeometry(window.devicePixelRatio || 1);
  const spots = placeSelectionButtons(placement, geometry);
  const deleteButton = renderSelectionButton(
    ctx,
    geometry,
    spots.delete,
    { idle: DELETE_BUTTON_BG, lit: DELETE_BUTTON_HOVER_BG },
    'close',
    stateOf('delete'),
  );
  const rotateButton = spots.rotate
    ? renderSelectionButton(
        ctx,
        geometry,
        spots.rotate,
        { idle: ROTATE_BUTTON_BG, lit: ROTATE_BUTTON_HOVER_BG },
        'reset',
        stateOf('rotate'),
      )
    : null;
  return { deleteButton, rotateButton };
}

/** One translucent preview sprite at a target tile. */
export interface GhostSprite {
  sprite: SpriteData;
  col: number;
  row: number;
  mirrored: boolean;
}

export interface EditorRenderState {
  showGrid: boolean;
  /**
   * Preview sprites, drawn in order with one shared validity tint: the item
   * being placed, or a dragged item followed by everything riding on it — the
   * group previews (and is accepted or refused) as one.
   */
  ghosts: GhostSprite[];
  ghostValid: boolean;
  selectedCol: number;
  selectedRow: number;
  selectedW: number;
  selectedH: number;
  hasSelection: boolean;
  isRotatable: boolean;
  /** Updated each frame by renderSelectionButtons */
  deleteButtonBounds: DeleteButtonBounds | null;
  /** Updated each frame by renderSelectionButtons */
  rotateButtonBounds: RotateButtonBounds | null;
  /** The button under the pointer, and the one held down (drawn lit / sunk). */
  hoveredButton: SelectionButton | null;
  pressedButton: SelectionButton | null;
  /** Whether to show ghost border (expansion tiles outside grid) */
  showGhostBorder: boolean;
  /** Hovered ghost border tile col (-1 to cols) */
  ghostBorderHoverCol: number;
  /** Hovered ghost border tile row (-1 to rows) */
  ghostBorderHoverRow: number;
  /** A box selection being dragged out, in tiles. */
  marquee: { col: number; row: number; w: number; h: number } | null;
  /** The other items of a Shift+click selection (highlighted, no buttons). */
  extraSelections: Array<{ col: number; row: number; w: number; h: number }>;
  /**
   * The box round every selected item, when there are several: the buttons
   * centre above it instead of sitting on the leading item.
   */
  selectionBox: { col: number; row: number; w: number; h: number } | null;
  /** Tiles of the sections the Select tool has picked (outlined). */
  sectionTiles: readonly number[];
  /** Tiles of the section the Select tool hovers, not yet picked (faintly outlined). */
  sectionHoverTiles: readonly number[];
}

/** The layout editor's overlays over a frame: grid, ghost border, section outlines,
 *  ghost previews, the box selection and the selected items with their buttons
 *  (whose bounds it writes back into `editor` for the hit test). */
export function renderEditorOverlay(
  ctx: CanvasRenderingContext2D,
  editor: EditorRenderState,
  view: {
    cols: number;
    rows: number;
    offsetX: number;
    offsetY: number;
    zoom: number;
    tileMap: TileTypeVal[][];
  },
): void {
  const { cols, rows, offsetX, offsetY, zoom, tileMap } = view;
  if (editor.showGrid) {
    renderGridOverlay(ctx, offsetX, offsetY, zoom, cols, rows, tileMap);
  }
  if (editor.showGhostBorder) {
    renderGhostBorder(
      ctx,
      offsetX,
      offsetY,
      zoom,
      cols,
      rows,
      editor.ghostBorderHoverCol,
      editor.ghostBorderHoverRow,
    );
  }
  renderTileSetOutline(
    ctx,
    editor.sectionHoverTiles,
    cols,
    offsetX,
    offsetY,
    zoom,
    SECTION_HOVER_OUTLINE,
    SECTION_HOVER_FILL,
  );
  renderTileSetOutline(
    ctx,
    editor.sectionTiles,
    cols,
    offsetX,
    offsetY,
    zoom,
    SECTION_PICKED_OUTLINE,
    SECTION_PICKED_FILL,
  );
  for (const ghost of editor.ghosts) {
    renderGhostPreview(
      ctx,
      ghost.sprite,
      ghost.col,
      ghost.row,
      editor.ghostValid,
      offsetX,
      offsetY,
      zoom,
      ghost.mirrored,
    );
  }
  if (editor.marquee) {
    const s = TILE_SIZE * zoom;
    const { col, row, w, h } = editor.marquee;
    ctx.save();
    ctx.fillStyle = MARQUEE_FILL;
    ctx.fillRect(offsetX + col * s, offsetY + row * s, w * s, h * s);
    ctx.restore();
    renderSelectionHighlight(ctx, col, row, w, h, offsetX, offsetY, zoom);
  }
  for (const extra of editor.extraSelections) {
    renderSelectionHighlight(ctx, extra.col, extra.row, extra.w, extra.h, offsetX, offsetY, zoom);
  }
  if (editor.hasSelection) {
    renderSelectionHighlight(
      ctx,
      editor.selectedCol,
      editor.selectedRow,
      editor.selectedW,
      editor.selectedH,
      offsetX,
      offsetY,
      zoom,
    );
    const buttons = renderSelectionButtons(
      ctx,
      {
        ...(editor.selectionBox
          ? { ...editor.selectionBox, centered: true }
          : {
              col: editor.selectedCol,
              row: editor.selectedRow,
              w: editor.selectedW,
              h: editor.selectedH,
            }),
        offsetX,
        offsetY,
        zoom,
        rotatable: editor.isRotatable,
      },
      editor.hoveredButton,
      editor.pressedButton,
    );
    editor.deleteButtonBounds = buttons.deleteButton;
    editor.rotateButtonBounds = buttons.rotateButton;
  } else {
    editor.deleteButtonBounds = null;
    editor.rotateButtonBounds = null;
  }
}
