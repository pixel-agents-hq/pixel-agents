/**
 * The agent label preview's workstation, read through the office's own rules
 * from the bundled furniture: a seat the office pairs with the PC, facing
 * out, with the desk and the PC drawn in front of the character and below
 * its head; the PC on only where its art has an "on" state in that
 * orientation; and no workstation at all where the catalogue lacks a piece.
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, test } from 'vitest';

import { buildFurnitureCatalog } from '../../core/src/assets/build.js';
import {
  CHARACTER_SITTING_OFFSET_PX,
  CHARACTER_Z_SORT_OFFSET,
  LABEL_PREVIEW_PC_TYPE,
  TOOL_OVERLAY_VERTICAL_OFFSET,
} from '../src/constants.js';
import { buildDynamicCatalog, getCatalogEntry } from '../src/office/layout/furnitureCatalog.js';
import { Direction, type SpriteData, TILE_SIZE } from '../src/office/types.js';
import {
  labelPreviewCharacter,
  labelPreviewScene,
} from '../src/settings/pages/labelPreviewScene.js';

const ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/assets');

/** The bundled catalogue, each sprite a blank of its asset's size. */
function loadBundledCatalog(drop: (id: string) => boolean = () => false): void {
  const catalog = buildFurnitureCatalog(ASSETS).filter((entry) => !drop(entry.id));
  const sprites: Record<string, SpriteData> = {};
  for (const entry of catalog) {
    sprites[entry.id] = Array.from({ length: entry.height }, () =>
      Array.from({ length: entry.width }, () => ''),
    );
  }
  assert.ok(buildDynamicCatalog({ catalog, sprites }));
}

describe('labelPreviewScene', () => {
  beforeEach(() => loadBundledCatalog());

  test('the sample sits facing out at a PC the office pairs with its seat, desk and PC in front of it', () => {
    const scene = labelPreviewScene(false, 0);
    assert.ok(scene);
    assert.equal(scene.seat.dir, Direction.DOWN);
    // As the renderer sorts a seated character: by the bottom of its tile.
    const characterZ = scene.seat.y + TILE_SIZE / 2 + CHARACTER_Z_SORT_OFFSET;
    const desk = scene.furniture.find((f) => f.uid === 'preview-desk');
    const pc = scene.furniture.find((f) => f.uid === 'preview-pc');
    const chair = scene.furniture.find((f) => f.uid === 'preview-chair');
    assert.ok(desk && pc && chair);
    assert.ok(desk.zY > characterZ && pc.zY > characterZ, 'desk and PC are drawn over the sitter');
    assert.ok(chair.zY < characterZ, 'the chair is behind the sitter');
    // Nothing in front reaches up over the head, where the label stands.
    const head = scene.seat.y + CHARACTER_SITTING_OFFSET_PX - TOOL_OVERLAY_VERTICAL_OFFSET;
    for (const piece of [desk, pc]) assert.ok(piece.y > head + TILE_SIZE);
  });

  test('working, the PC shows its "on" art only where it has one in that orientation', () => {
    const working = labelPreviewScene(true, 0);
    const pc = working?.furniture.find((f) => f.uid === 'preview-pc');
    assert.ok(pc);
    // The bundled PC has "on" art only facing front: its back stays as it is.
    assert.equal(pc.sprite, getCatalogEntry(LABEL_PREVIEW_PC_TYPE)?.sprite);
  });

  test('without one of its pieces (assets not loaded, an external set without them) there is no workstation', () => {
    loadBundledCatalog((id) => id === LABEL_PREVIEW_PC_TYPE);
    assert.equal(labelPreviewScene(false, 0), null);
  });
});

describe("the label preview's character", () => {
  test('is any of the cast, by the draw: not always the first', () => {
    const count = 6;
    const drawn = new Set<number>();
    for (let pick = 0; pick < 1; pick += 0.01) {
      const character = labelPreviewCharacter(pick, count);
      assert.ok(Number.isInteger(character) && character >= 0 && character < count);
      drawn.add(character);
    }
    assert.equal(drawn.size, count);
    assert.equal(labelPreviewCharacter(0, count), 0);
    assert.equal(labelPreviewCharacter(0.999, count), count - 1);
  });

  test('stays inside a cast of one, and one that shrank', () => {
    assert.equal(labelPreviewCharacter(0.7, 1), 0);
    assert.equal(labelPreviewCharacter(0.7, 0), 0);
    assert.equal(labelPreviewCharacter(1, 4), 3);
    // The same draw in a smaller cast: still one of it.
    assert.equal(labelPreviewCharacter(0.9, 28), 25);
    assert.equal(labelPreviewCharacter(0.9, 3), 2);
  });
});
