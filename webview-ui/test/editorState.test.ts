/**
 * Unit tests for EditorState: the placement-colour rule (what the Furniture
 * Copy tool lifts off a placed item — a colour or its absence — styles that
 * copy over the palette colour, until the palette sliders are touched again),
 * the selection list, the box selection, and section picks.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { beforeAll, describe, test } from 'vitest';

import type { ColorValue } from '../src/components/ui/types.js';
import { EditorState, sectionKindOf } from '../src/office/editor/editorState.js';
import { restyleSection } from '../src/office/editor/tileSections.js';
import { buildDynamicCatalog } from '../src/office/layout/furnitureCatalog.js';
import type { OfficeLayout } from '../src/office/types.js';
import { EditTool, TileType } from '../src/office/types.js';

const PALETTE: ColorValue = { h: 0, s: 0, b: 0, c: 0, colorize: true };
const COPIED: ColorValue = { h: 200, s: 50, b: 10, c: 0 };

function withPalette(): EditorState {
  const state = new EditorState();
  state.setPaletteColor(PALETTE);
  return state;
}

test('a plain catalog pick takes the palette colour', () => {
  const state = withPalette();
  state.placing = { type: 'PC_FRONT_OFF' };
  assert.deepEqual(state.placementColor(), PALETTE);
});

test('a copied colour wins over the palette colour', () => {
  const state = withPalette();
  state.pickUpCopy({ type: 'PC_FRONT_OFF', color: COPIED });
  assert.deepEqual(state.placementColor(), COPIED);
});

test('a copy of an uncoloured item stays uncoloured under a palette colour', () => {
  const state = withPalette();
  state.pickUpCopy({ type: 'PC_FRONT_OFF' });
  assert.equal(state.placementColor(), null);
});

test('rotating or toggling the copy keeps its copied absence of colour', () => {
  const state = withPalette();
  state.pickUpCopy({ type: 'PC_FRONT_OFF' });
  state.placing = { ...state.placing!, type: 'PC_SIDE' };
  assert.equal(state.placementColor(), null);
});

test('touching the palette after a copy hands the colour back to the palette', () => {
  for (const color of [COPIED, undefined]) {
    const state = withPalette();
    state.pickUpCopy({ type: 'PC_FRONT_OFF', color });
    const next: ColorValue = { h: 30, s: 0, b: 0, c: 0, colorize: true };
    state.setPaletteColor(next);
    assert.deepEqual(state.placementColor(), next);
  }
});

test('the copied colour is the copy’s own — editing the source later does not restyle it', () => {
  const state = new EditorState();
  const source = { type: 'PC_FRONT_OFF', color: { ...COPIED } };
  state.pickUpCopy(source);
  source.color.h = 0;
  assert.deepEqual(state.placementColor(), COPIED);
});

describe('the selection', () => {
  test('is one list, the first item leading', () => {
    const state = new EditorState();
    assert.equal(state.selectedFurnitureUid, null);
    assert.deepEqual(state.extraSelectedUids, []);
    state.setSelectionGroup(['a', 'b', 'c']);
    assert.equal(state.selectedFurnitureUid, 'a');
    assert.deepEqual(state.extraSelectedUids, ['b', 'c']);
    assert.deepEqual(state.selectedUids, ['a', 'b', 'c']);
    state.reset();
    assert.deepEqual(state.selectedUids, []);
  });

  test('Shift+click toggles an item and always collapses the tool tab', () => {
    const state = new EditorState();
    state.selectPlacedFurniture('a');
    state.activeTool = EditTool.TILE_PAINT;
    state.toggleFurnitureInSelection('b');
    assert.deepEqual(state.selectedUids, ['a', 'b']);
    assert.equal(state.activeTool, EditTool.SELECT);
    state.toggleFurnitureInSelection('a');
    state.toggleFurnitureInSelection('b');
    state.activeTool = EditTool.TILE_PAINT;
    state.toggleFurnitureInSelection('c');
    state.toggleFurnitureInSelection('c');
    assert.deepEqual(state.selectedUids, []);
    assert.equal(state.activeTool, EditTool.SELECT);
  });

  test('an empty group clears the selection and keeps the tool', () => {
    const state = new EditorState();
    state.selectPlacedGroup(['a']);
    state.activeTool = EditTool.TILE_PAINT;
    state.selectPlacedGroup([]);
    assert.deepEqual(state.selectedUids, []);
    assert.equal(state.activeTool, EditTool.TILE_PAINT);
  });
});

describe('a box selection', () => {
  beforeAll(() => {
    const catalog = ['A', 'B'].map((id) => ({
      id,
      label: id,
      category: 'misc',
      width: 16,
      height: 16,
      footprintW: 1,
      footprintH: 1,
      isDesk: false,
    }));
    const sprites = Object.fromEntries(catalog.map((a) => [a.id, [['']]]));
    assert.ok(buildDynamicCatalog({ catalog, sprites }));
  });

  const layout: OfficeLayout = {
    version: 1,
    cols: 6,
    rows: 2,
    tiles: new Array(12).fill(TileType.FLOOR_1),
    furniture: [
      { uid: 'a', type: 'A', col: 0, row: 0 },
      { uid: 'b', type: 'B', col: 4, row: 0 },
    ],
  };

  test('selects what it catches, or adds it to the selection when Shift began it', () => {
    const state = new EditorState();
    assert.deepEqual(state.marqueeSelection(layout), []);
    state.setSelectionGroup(['a']);
    state.marquee = { startCol: 5, startRow: 1, endCol: 3, endRow: 0, additive: false };
    assert.deepEqual(state.marqueeSelection(layout), ['b']);
    state.marquee.additive = true;
    assert.deepEqual(state.marqueeSelection(layout), ['a', 'b']);
  });
});

describe('section picks', () => {
  const GREY: ColorValue = { h: 0, s: 0, b: 0, c: 0 };
  const TAN: ColorValue = { h: 30, s: 35, b: -10, c: 0 };
  const F1 = TileType.FLOOR_1;
  const F2 = TileType.FLOOR_2;
  /** F1 F2 F1 on one row, all grey: three sections of one tile. */
  function strip(): OfficeLayout {
    return {
      version: 1,
      cols: 3,
      rows: 1,
      tiles: [F1, F2, F1],
      tileColors: [{ ...GREY }, { ...GREY }, { ...GREY }],
      furniture: [],
    };
  }

  test('each Select tool picks its own kind', () => {
    assert.equal(sectionKindOf(EditTool.FLOOR_SECTION), 'floor');
    assert.equal(sectionKindOf(EditTool.WALL_SECTION), 'wall');
    assert.equal(sectionKindOf(EditTool.TILE_PAINT), null);
  });

  test('a fresh pick replaces, Shift adds, Shift on a picked one drops it', () => {
    const state = new EditorState();
    const layout = strip();
    assert.equal(state.pickSection(layout, 0, 0, 'wall', false), null);
    assert.equal(state.section, null);
    assert.equal(state.sectionPicks, 0);

    assert.equal(state.pickSection(layout, 0, 0, 'floor', false), 'fresh');
    assert.deepEqual(state.section, { kind: 'floor', anchors: [0], tiles: [0] });
    assert.equal(state.pickSection(layout, 2, 0, 'floor', true), 'changed');
    assert.deepEqual(state.section, { kind: 'floor', anchors: [0, 2], tiles: [0, 2] });
    assert.equal(state.pickSection(layout, 0, 0, 'floor', true), 'changed');
    assert.deepEqual(state.section, { kind: 'floor', anchors: [2], tiles: [2] });
    assert.equal(state.pickSection(layout, 2, 0, 'floor', true), 'changed');
    assert.equal(state.section, null);
    assert.equal(state.pickSection(layout, 1, 0, 'floor', true), 'fresh');
    assert.deepEqual(state.section, { kind: 'floor', anchors: [1], tiles: [1] });
    assert.equal(state.sectionPicks, 5);
  });

  test('undoing a restyle re-finds the picked tiles from the ones clicked', () => {
    const state = new EditorState();
    const before = strip();
    state.pickSection(before, 0, 0, 'floor', false);
    // Restyled to F2 grey, tile 0 joins tile 1's section; undo goes back.
    const after = restyleSection(before, [0], { kind: 'floor', tileType: F2, color: GREY });
    assert.equal(state.repickSections(before, after), 0);
    assert.deepEqual(state.section, { kind: 'floor', anchors: [0], tiles: [0, 1] });
    assert.equal(state.repickSections(after, before), 0);
    assert.deepEqual(state.section, { kind: 'floor', anchors: [0], tiles: [0] });
    // A different colour is a different section: the pick keeps to tile 0.
    const tan = restyleSection(before, [0], { kind: 'floor', tileType: F1, color: TAN });
    assert.equal(state.repickSections(before, tan), 0);
    assert.deepEqual(state.section?.tiles, [0]);
  });

  test('a grid that changed size drops the pick', () => {
    const state = new EditorState();
    const before = strip();
    state.pickSection(before, 0, 0, 'floor', false);
    const wider: OfficeLayout = {
      ...before,
      cols: 4,
      tiles: [...before.tiles, F1],
      tileColors: [...before.tileColors!, { ...GREY }],
    };
    assert.equal(state.repickSections(before, wider), null);
    assert.equal(state.section, null);
    assert.equal(state.repickSections(wider, before), null);
  });
});
