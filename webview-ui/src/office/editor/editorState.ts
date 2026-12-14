import type { SectionKind } from '../../../../core/src/layout/sections.js';
import { sectionAt, sectionKindAt } from '../../../../core/src/layout/sections.js';
import type { ColorValue } from '../../components/ui/types.js';
import {
  CARPET_DEFAULT_ACCENT_COLOR,
  CARPET_DEFAULT_COLOR,
  DEFAULT_FLOOR_COLOR,
  DEFAULT_WALL_COLOR,
  UNDO_STACK_MAX_SIZE,
} from '../../constants.js';
import type { OfficeLayout, TileType as TileTypeVal } from '../types.js';
import { EditTool, TileType } from '../types.js';
import { furnitureInBox } from './editorActions.js';

/**
 * The sections a Select tool has picked: the tiles clicked (`anchors`) and
 * every tile of their sections, all of one kind. The tiles are fixed at the
 * pick, so restyling a section into its neighbour's look doesn't swallow the
 * neighbour; only undo / redo re-derive them from the anchors.
 */
export interface SectionSelection {
  kind: SectionKind;
  anchors: number[];
  tiles: number[];
}

/** The kind of section a tool picks: the Floor / Walls Select tools, null for any other. */
export function sectionKindOf(tool: EditTool): SectionKind | null {
  if (tool === EditTool.FLOOR_SECTION) return 'floor';
  if (tool === EditTool.WALL_SECTION) return 'wall';
  return null;
}

/**
 * A catalog item queued for placement. `color` is what the Copy tool lifted off
 * a placed item: a colour, or null for an item that had none — an absence is
 * copied too, so it must not fall through to the palette. Absent (undefined)
 * when nothing was copied: a plain catalog pick, which takes the palette colour.
 */
export interface FurniturePlacement {
  type: string;
  color?: ColorValue | null;
}

/** The selected item's on-canvas buttons. */
export type SelectionButton = 'rotate' | 'delete';

export class EditorState {
  isEditMode = false;
  activeTool: EditTool = EditTool.SELECT;
  selectedTileType: TileTypeVal = TileType.FLOOR_1;
  /**
   * The catalog item being placed, or null when none is picked. `color` is
   * set only when the Copy tool lifted the item off a placed one: that copy
   * goes down in the colour it was taken in (uncoloured included), and nothing
   * else does. Type and
   * colour travel together, so picking another catalog item (or clearing the
   * pick) replaces both in one assignment.
   */
  placing: FurniturePlacement | null = null;

  /** The selected item's button under the pointer, and the one held down: a
   *  press acts on release over the same button, as a DOM button does. */
  selectionButtonHover: SelectionButton | null = null;
  selectionButtonPressed: SelectionButton | null = null;

  // Floor color settings (applied to new tiles when painting)
  floorColor: ColorValue = { ...DEFAULT_FLOOR_COLOR };

  // Wall colour (applied to wall tiles as they are painted, like the floor's)
  wallColor: ColorValue = { ...DEFAULT_WALL_COLOR };

  // Selected wall set index (0-based, indexes into loaded wall sets)
  selectedWallSet = 0;

  /** Sections picked by the Floor / Walls Select tool (see SectionSelection). */
  section: SectionSelection | null = null;
  /** Counts section picks: each pick's restyles share one undo entry, `section:<n>`. */
  sectionPicks = 0;
  /** The hovered section, kept while neither the layout nor the hovered tile changes (it's asked every frame). */
  private hoverSectionCache: { layout: OfficeLayout; idx: number; tiles: number[] } | null = null;
  /** `performance.now()` until which selection outlines stay hidden (set by each colour edit). */
  outlineHiddenUntil = 0;

  // Tracks toggle direction during wall drag (true=adding walls, false=removing, null=undecided)
  wallDragAdding: boolean | null = null;

  /**
   * Palette-wide colour for new furniture: set from the Furniture tab's Color
   * sliders, tints every catalog thumbnail, and applies to whatever is placed.
   */
  pickedFurnitureColor: ColorValue | null = null;

  /** Tool the colour eyedropper returns to once it has taken a colour (or is cancelled). */
  colorPickReturnTool: EditTool = EditTool.SELECT;

  // Ghost preview position
  ghostCol = -1;
  ghostRow = -1;
  ghostValid = false;

  // Selection
  /**
   * Every selected placed item, the leading one first: the one whose colour
   * the sliders show and that carries the rotate / delete buttons. The rest
   * came with it (Shift+click or a box): colour, rotate, on/off, delete and
   * drag act on all of them. Written only through {@link setSelectionGroup}.
   */
  selectedUids: string[] = [];
  /**
   * A box selection being dragged out from empty floor: its corner tiles
   * (inclusive, either order). `additive` (Shift at the press) adds what it
   * catches to the selection instead of replacing it.
   */
  marquee: {
    startCol: number;
    startRow: number;
    endCol: number;
    endRow: number;
    additive: boolean;
  } | null = null;

  // Mouse drag state (tile paint)
  isDragging = false;

  /**
   * The run of edits the newest undo entry covers, so a continuous gesture
   * collapses to one undo: `'stroke'` for a floor / wall / erase / carpet
   * click-drag, `` `color:${uid}` `` for a placed item's colour sliders. An edit pushes undo only when its key
   * differs from this one (see {@link beginEdit}); null means the next edit
   * always starts a fresh entry. Cleared by endStroke (mouse up / leave, tool
   * change, Esc), by selection changes, and by undo / redo.
   */
  undoSession: string | null = null;

  // Undo / Redo stacks
  undoStack: OfficeLayout[] = [];
  redoStack: OfficeLayout[] = [];

  // Dirty flag — true when layout differs from last save
  isDirty = false;

  // Drag-to-move state
  dragUid: string | null = null;
  dragStartCol = 0;
  dragStartRow = 0;
  dragOffsetCol = 0;
  dragOffsetRow = 0;
  isDragMoving = false;
  /**
   * Alt held during the current drag → drop a copy of the item (and everything
   * on its surface) instead of moving it. Tracked live off every mouse event of
   * the drag, so pressing or releasing Alt mid-drag flips the ghost, and the
   * drop always commits whatever the ghost last showed.
   */
  dragDuplicate = false;

  // ── Carpet editor state ──────────────────────────────────────────
  /** Currently selected carpet variant for paint. */
  carpetVariant = 0;
  /** Main color applied by the carpet paint tool. */
  carpetColor: ColorValue = { ...CARPET_DEFAULT_COLOR };
  /** Accent color applied by the carpet paint tool. */
  carpetAccentColor: ColorValue = { ...CARPET_DEFAULT_ACCENT_COLOR };
  /** Stroke direction: true=erase, false=paint, null=stroke not yet started. */
  carpetDragErasing: boolean | null = null;

  // ── Area editor state ────────────────────────────────────────────
  /** Which Area label is the AREA_PAINT tool currently painting. */
  selectedAreaLabel: string | null = null;
  /** First tile of an area drag sets direction: true=erase same label, false=paint. */
  areaDragErasing: boolean | null = null;

  /**
   * Enter the undo session an edit belongs to. Returns true when the edit opens
   * a new undo entry — the caller pushes undo then — and false when it extends
   * the session the newest entry already covers. `null` is a discrete edit:
   * always its own entry, and it ends whatever session was running.
   */
  beginEdit(session: string | null): boolean {
    const fresh = session === null || session !== this.undoSession;
    this.undoSession = session;
    return fresh;
  }

  /** Close the current stroke (or slider run) so the next edit starts a fresh undo entry. */
  endStroke(): void {
    this.undoSession = null;
    this.carpetDragErasing = null;
    this.areaDragErasing = null;
    this.wallDragAdding = null;
  }

  pushUndo(layout: OfficeLayout): void {
    this.undoStack.push(layout);
    // Limit undo stack size
    if (this.undoStack.length > UNDO_STACK_MAX_SIZE) {
      this.undoStack.shift();
    }
  }

  popUndo(): OfficeLayout | null {
    return this.undoStack.pop() || null;
  }

  pushRedo(layout: OfficeLayout): void {
    this.redoStack.push(layout);
    if (this.redoStack.length > UNDO_STACK_MAX_SIZE) {
      this.redoStack.shift();
    }
  }

  popRedo(): OfficeLayout | null {
    return this.redoStack.pop() || null;
  }

  clearRedo(): void {
    this.redoStack = [];
  }

  /**
   * Pick the section of `kind` under (col,row): a fresh pick replaces the
   * picked ones; `additive` (Shift) adds it, or drops it when it's picked
   * already. Returns 'fresh' for a fresh pick (the brush then takes its look),
   * 'changed' for an add or a drop, null when the tile isn't of that kind.
   */
  pickSection(
    layout: OfficeLayout,
    col: number,
    row: number,
    kind: SectionKind,
    additive: boolean,
  ): 'fresh' | 'changed' | null {
    const idx = row * layout.cols + col;
    if (sectionKindAt(layout, idx) !== kind) return null;
    const section = sectionAt(layout, col, row);
    const picked = this.section?.kind === kind ? this.section : null;
    let result: 'fresh' | 'changed';
    if (additive && picked) {
      if (picked.tiles.includes(idx)) {
        const drop = new Set(section);
        const tiles = picked.tiles.filter((t) => !drop.has(t));
        this.section = tiles.length
          ? { kind, anchors: picked.anchors.filter((a) => !drop.has(a)), tiles }
          : null;
      } else {
        const tiles = [...new Set([...picked.tiles, ...section])].sort((a, b) => a - b);
        this.section = { kind, anchors: [...picked.anchors, idx], tiles };
      }
      result = 'changed';
    } else {
      this.section = { kind, anchors: [idx], tiles: section };
      result = 'fresh';
    }
    this.sectionPicks++;
    return result;
  }

  /**
   * After undo / redo: the picked tiles are re-found from the tiles clicked,
   * since the sections may have looked different then. A grid that changed
   * size drops the pick (its tile numbers mean other tiles now). Returns the
   * first anchor still picked (the brush takes its look), else null.
   */
  repickSections(before: OfficeLayout, after: OfficeLayout): number | null {
    const picked = this.section;
    if (!picked) return null;
    const anchors = picked.anchors.filter((a) => sectionKindAt(after, a) === picked.kind);
    if (before.cols !== after.cols || before.rows !== after.rows || anchors.length === 0) {
      this.section = null;
      return null;
    }
    const tiles = new Set<number>();
    for (const a of anchors) {
      for (const t of sectionAt(after, a % after.cols, Math.floor(a / after.cols))) tiles.add(t);
    }
    this.section = { kind: picked.kind, anchors, tiles: [...tiles].sort((x, y) => x - y) };
    return anchors[0];
  }

  /** Every tile of the section under (col,row), for the hover outline. */
  hoveredSectionTiles(layout: OfficeLayout, col: number, row: number): number[] {
    const idx = row * layout.cols + col;
    const cached = this.hoverSectionCache;
    if (cached?.layout === layout && cached.idx === idx) return cached.tiles;
    const tiles = sectionAt(layout, col, row);
    this.hoverSectionCache = { layout, idx, tiles };
    return tiles;
  }

  /**
   * Set (or clear) the selected placed item. A new selection ends any colour
   * slider run, so re-selecting an item and dragging its sliders again is a
   * fresh undo entry.
   */
  setSelection(uid: string | null): void {
    this.setSelectionGroup(uid ? [uid] : []);
  }

  /** Select several items, the first one leading (see selectedUids). */
  setSelectionGroup(uids: readonly string[]): void {
    this.selectedUids = [...uids];
    this.undoSession = null;
  }

  /** The leading selected item, or null when nothing is selected. */
  get selectedFurnitureUid(): string | null {
    return this.selectedUids[0] ?? null;
  }

  /** The selected items after the leading one; empty for a one-item selection. */
  get extraSelectedUids(): string[] {
    return this.selectedUids.slice(1);
  }

  /**
   * Select several placed items as a click selects one: the open tool tab
   * collapses, so the toolbar shows their controls. Empty clears the selection.
   */
  selectPlacedGroup(uids: readonly string[]): void {
    this.setSelectionGroup(uids);
    if (uids.length === 0) return;
    this.collapseToolTab();
  }

  /**
   * Shift+click on a placed item: add it to the selection, or take it out when
   * it's already in. Like a plain click it collapses the open tool tab.
   */
  toggleFurnitureInSelection(uid: string): void {
    const uids = this.selectedUids;
    this.setSelectionGroup(uids.includes(uid) ? uids.filter((u) => u !== uid) : [...uids, uid]);
    this.collapseToolTab();
  }

  /**
   * What a drag of `dragUid` moves, the dragged item first: the whole
   * selection when the dragged item is part of it, else the item alone (none
   * without a drag).
   */
  dragGroup(): string[] {
    const dragUid = this.dragUid;
    if (!dragUid) return [];
    const uids = this.selectedUids;
    return uids.includes(dragUid) ? [dragUid, ...uids.filter((u) => u !== dragUid)] : [dragUid];
  }

  /**
   * What letting go of the box selection would leave selected: what the box
   * catches, added to the selection when Shift began it. Empty without a box.
   * The highlight while dragging and the selection on release both read it.
   */
  marqueeSelection(layout: OfficeLayout): string[] {
    const m = this.marquee;
    if (!m) return [];
    const caught = furnitureInBox(layout, m.startCol, m.startRow, m.endCol, m.endRow);
    return m.additive ? [...new Set([...this.selectedUids, ...caught])] : caught;
  }

  clearSelection(): void {
    this.setSelection(null);
  }

  /**
   * Select a placed item the way a click on it does, collapsing whatever tool
   * tab is open: picking something out of the office means "work on this one",
   * so the Furniture / Floor / Walls panel gets out of the way and the toolbar
   * is left showing the item's own controls. The picked catalog type survives —
   * reopening the Furniture tab resumes placing what was being placed.
   */
  selectPlacedFurniture(uid: string): void {
    this.selectPlacedGroup([uid]);
  }

  /** Back to the Select tool with no ghost: the open tool tab gets out of the way. */
  private collapseToolTab(): void {
    this.activeTool = EditTool.SELECT;
    this.clearGhost();
  }

  /** Asset ID of the catalog item being placed, or '' when none is picked. */
  get placingType(): string {
    return this.placing?.type ?? '';
  }

  /**
   * Furniture Copy: queue a copy of a placed item — its type, and its colour
   * for this copy only (writing the palette-wide colour would restyle every
   * catalog preview). An uncoloured item is copied as explicitly uncoloured.
   */
  pickUpCopy(item: { type: string; color?: ColorValue }): void {
    this.placing = { type: item.type, color: item.color ? { ...item.color } : null };
  }

  /**
   * Colour the next placed item gets, and the colour its ghost previews: what
   * the Copy tool lifted off an existing item — a colour or its absence — wins
   * over the palette-wide one, for as long as that copy is what's being placed.
   */
  placementColor(): ColorValue | null {
    const placing = this.placing;
    if (placing && placing.color !== undefined) return placing.color;
    return this.pickedFurnitureColor;
  }

  /**
   * Set the palette-wide colour. Reaching for the sliders is a deliberate
   * choice of colour, so it also governs the item being placed — it outranks
   * whatever the Copy tool lifted off a placed item.
   */
  setPaletteColor(color: ColorValue | null): void {
    this.pickedFurnitureColor = color;
    if (this.placing && this.placing.color !== undefined)
      this.placing = { type: this.placing.type };
  }

  /**
   * Arm the colour-only eyedropper, remembering the tool to come back to — it
   * can be armed from the palette sliders (Furniture tab) or from a selected
   * item's sliders, and each has to return to its own tool.
   */
  beginColorPick(): void {
    if (this.activeTool === EditTool.COLOR_PICK) return;
    this.colorPickReturnTool = this.activeTool;
    this.activeTool = EditTool.COLOR_PICK;
    this.clearGhost();
  }

  /** Leave the colour eyedropper, armed or spent, for the tool it came from. */
  endColorPick(): void {
    this.activeTool = this.colorPickReturnTool;
  }

  clearGhost(): void {
    this.ghostCol = -1;
    this.ghostRow = -1;
    this.ghostValid = false;
  }

  startDrag(
    uid: string,
    startCol: number,
    startRow: number,
    offsetCol: number,
    offsetRow: number,
    duplicate = false,
  ): void {
    this.dragUid = uid;
    this.dragStartCol = startCol;
    this.dragStartRow = startRow;
    this.dragOffsetCol = offsetCol;
    this.dragOffsetRow = offsetRow;
    this.isDragMoving = false;
    this.dragDuplicate = duplicate;
  }

  clearDrag(): void {
    this.dragUid = null;
    this.isDragMoving = false;
    this.dragDuplicate = false;
  }

  reset(): void {
    this.activeTool = EditTool.SELECT;
    this.selectedUids = [];
    this.ghostCol = -1;
    this.ghostRow = -1;
    this.ghostValid = false;
    this.isDragging = false;
    this.wallDragAdding = null;
    this.undoStack = [];
    this.redoStack = [];
    this.isDirty = false;
    this.dragUid = null;
    this.isDragMoving = false;
    this.dragDuplicate = false;
    this.carpetVariant = 0;
    this.carpetColor = { ...CARPET_DEFAULT_COLOR };
    this.carpetAccentColor = { ...CARPET_DEFAULT_ACCENT_COLOR };
    this.carpetDragErasing = null;
    this.undoSession = null;
    this.selectedAreaLabel = null;
    this.areaDragErasing = null;
    this.section = null;
    this.hoverSectionCache = null;
  }
}
