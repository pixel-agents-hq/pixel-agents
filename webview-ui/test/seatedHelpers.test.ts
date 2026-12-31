/**
 * Seat Sub-agents at PCs (Settings → General, off by default): a sub-agent that
 * starts takes the free workstation seat closest to its lead, types there and
 * keeps the chair until its task ends. With no PC free it stands by its lead,
 * and an agent that finds every seat taken gets a helper's.
 *
 * Desks stand in a row, each a table with a PC and a chair below it; the plain
 * chair has no PC.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { afterEach, beforeAll, beforeEach, test } from 'vitest';

import { HELPER_FOLLOW_RADIUS_TILES, HELPER_STAND_UP_DELAY_SEC } from '../src/constants.js';
import { OfficeState } from '../src/office/engine/officeState.js';
import type { LoadedAssetData } from '../src/office/layout/furnitureCatalog.js';
import { buildDynamicCatalog } from '../src/office/layout/furnitureCatalog.js';
import type { Character, OfficeLayout, PlacedFurniture } from '../src/office/types.js';
import { CharacterState, TILE_SIZE, TileType } from '../src/office/types.js';
import { setOwnSettings } from '../src/settings/settingsStore.js';

type CatalogAsset = LoadedAssetData['catalog'][number];

beforeAll(() => {
  const asset = (id: string, category: string, extra: Partial<CatalogAsset> = {}) => ({
    id,
    label: id,
    category,
    width: TILE_SIZE,
    height: TILE_SIZE,
    footprintW: 1,
    footprintH: 1,
    isDesk: category === 'desks',
    ...extra,
  });
  const pc = {
    groupId: 'PC',
    orientation: 'front',
    canPlaceOnSurfaces: true,
    interactive: {
      agentUse: 'workstation' as const,
      panel: 'terminal' as const,
      states: [{ state: 'on', when: ['agentWorking' as const] }],
    },
  };
  const catalog: CatalogAsset[] = [
    asset('TABLE', 'desks'),
    asset('PC_OFF', 'misc', { ...pc, state: 'off' }),
    asset('PC_ON', 'misc', { ...pc, state: 'on' }),
    asset('CHAIR', 'chairs', { groupId: 'CHAIR', orientation: 'back' }),
  ];
  const sprites = Object.fromEntries(catalog.map((a) => [a.id, [['x']]]));
  assert.ok(buildDynamicCatalog({ catalog, sprites }));
});

beforeEach(() => setOwnSettings({ seatSubagents: true }));
afterEach(() => setOwnSettings({ seatSubagents: false }));

const COLS = 20;
const ROWS = 9;

/** An office with a PC desk at each of `cols`, and one plain chair. */
function layoutWithDesks(cols: number[]): OfficeLayout {
  const desk = (col: number): PlacedFurniture[] => [
    { uid: `table-${col}`, type: 'TABLE', col, row: 3 },
    { uid: `pc-${col}`, type: 'PC_OFF', col, row: 3 },
    { uid: `chair-${col}`, type: 'CHAIR', col, row: 4 },
  ];
  return {
    version: 1,
    cols: COLS,
    rows: ROWS,
    tiles: new Array<TileType>(COLS * ROWS).fill(TileType.FLOOR_1),
    furniture: [...cols.flatMap(desk), { uid: 'plain', type: 'CHAIR', col: 3, row: 7 }],
  };
}

/** That office with agent 1 at the desk in column 2. */
function office(cols: number[]): OfficeState {
  const os = new OfficeState(layoutWithDesks(cols));
  os.addAgent(1, 0, 0, 'chair-2', true);
  assert.equal(os.characters.get(1)!.seatId, 'chair-2');
  return os;
}

function helper(os: OfficeState, tool: string): Character {
  return os.characters.get(os.addSubagent(1, tool))!;
}

/** Run the office for `seconds` in 1/30 s frames. */
function run(os: OfficeState, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 30) os.update(1 / 30);
}

function distance(ch: Character, col: number, row: number): number {
  return Math.max(Math.abs(ch.tileCol - col), Math.abs(ch.tileRow - row));
}

test('off, a helper takes no seat, as before', () => {
  setOwnSettings({ seatSubagents: false });
  const os = office([2, 6]);
  const h = helper(os, 'a');
  run(os, 5);

  assert.equal(h.seatId, null);
  assert.equal(os.seats.get('chair-6')!.assigned, false);
  assert.ok(distance(h, 2, 4) <= HELPER_FOLLOW_RADIUS_TILES);
});

test('each helper gets a PC of its own, the closest to its lead first', () => {
  const os = office([2, 6, 10, 14]);
  const helpers = ['a', 'b', 'c'].map((tool) => helper(os, tool));
  run(os, 5);

  assert.deepEqual(
    helpers.map((h) => h.seatId),
    ['chair-6', 'chair-10', 'chair-14'],
  );
  for (const h of helpers) {
    const seat = os.seats.get(h.seatId!)!;
    assert.deepEqual([h.tileCol, h.tileRow, h.dir], [seat.seatCol, seat.seatRow, seat.facingDir]);
    assert.equal(h.state, CharacterState.TYPE);
  }
});

test('with every PC taken a helper stands by its lead, not in a chair without one', () => {
  const os = office([2, 6]);
  helper(os, 'a');
  const second = helper(os, 'b');
  run(os, 5);

  assert.equal(second.seatId, null);
  assert.equal(os.seats.get('plain')!.assigned, false);
  assert.ok(distance(second, 2, 4) <= HELPER_FOLLOW_RADIUS_TILES);
});

test('its PC is on while it works, through the gaps between tools, and off once it waits', () => {
  const os = office([2, 6]);
  const h = helper(os, 'a');
  run(os, 5);
  assert.equal(os.pieceShownState('pc-6'), 'on');

  os.setAgentActive(h.id, false);
  run(os, HELPER_STAND_UP_DELAY_SEC / 2);
  assert.equal(os.pieceShownState('pc-6'), 'on');

  run(os, HELPER_STAND_UP_DELAY_SEC);
  assert.equal(os.pieceShownState('pc-6'), null);
  assert.deepEqual([h.tileCol, h.tileRow], [6, 4], 'still in its chair');
});

test('a click on its PC leads to its lead, the one with a terminal', () => {
  const os = office([2, 6]);
  helper(os, 'a');
  run(os, 1);
  assert.deepEqual(os.pieces.view('pc-6', { readOnly: false })?.click, {
    kind: 'agentTerminal',
    agentId: 1,
  });
});

const look = (ch: Character) => `${ch.palette}/${ch.repeat}`;

test('each helper is a character of its own, the same one after a reload', () => {
  const looks = () => {
    const os = office([2, 6, 10]);
    const all = [os.characters.get(1)!, ...['a', 'b', 'c'].map((tool) => helper(os, tool))];
    return all.map(look);
  };
  const first = looks();
  assert.equal(new Set(first).size, 4);
  assert.deepEqual(looks(), first);
});

test('off, a helper wears its lead’s look; on, a new look for the lead leaves it alone', () => {
  const os = office([2, 6]);
  const own = helper(os, 'a');
  const before = look(own);
  setOwnSettings({ seatSubagents: false });
  const copy = helper(os, 'b');
  assert.equal(look(copy), look(os.characters.get(1)!));

  os.setAgentLook(1, 5, 0);
  assert.deepEqual([look(copy), look(own)], ['5/0', before]);
});

test('its seat is free again when its task ends', () => {
  const os = office([2, 6]);
  helper(os, 'a');
  os.removeSubagent(1, 'a');
  assert.equal(os.seats.get('chair-6')!.assigned, false);
  assert.equal(helper(os, 'b').seatId, 'chair-6');
});

test('a resync puts each helper back in its own seat, whatever the order', () => {
  const os = office([2, 6, 10]);
  const looks = [helper(os, 'a'), helper(os, 'b')].map(look);

  os.detachSubagentsForResync();
  const b = helper(os, 'b');
  const a = helper(os, 'a');

  assert.deepEqual([a.seatId, b.seatId], ['chair-6', 'chair-10']);
  assert.deepEqual([look(a), look(b)], looks);
  assert.deepEqual([b.tileCol, b.matrixEffect], [10, null]);
});

test('an agent that finds every seat taken gets a helper’s, which goes to its lead', () => {
  const os = office([2, 14]);
  const h = helper(os, 'a');
  os.addAgent(2, 1, 0, 'plain', true);
  run(os, 2);

  os.addAgent(3, 2, 0, undefined, true);
  run(os, 15);

  assert.equal(os.characters.get(3)!.seatId, 'chair-14');
  assert.equal(h.seatId, null);
  assert.ok(distance(h, 2, 4) <= HELPER_FOLLOW_RADIUS_TILES, 'walked back to its lead');
});

test('a helper whose desk is removed goes to stand by its lead', () => {
  const os = office([2, 14]);
  const h = helper(os, 'a');
  run(os, 2);

  os.rebuildFromLayout(layoutWithDesks([2]));
  run(os, 15);

  assert.equal(h.seatId, null);
  assert.ok(distance(h, 2, 4) <= HELPER_FOLLOW_RADIUS_TILES);
});

test('an agent whose desk is removed gets a helper’s when no other seat is free', () => {
  const os = office([2, 14]);
  const h = helper(os, 'a');
  os.addAgent(2, 1, 0, 'plain', true);

  os.rebuildFromLayout(layoutWithDesks([14]));
  run(os, 1);

  assert.equal(os.characters.get(1)!.seatId, 'chair-14');
  assert.equal(h.seatId, null);
});

test('a helper that gives up a chair right by its lead still gets off it', () => {
  const os = office([2, 4]);
  const h = helper(os, 'a');
  os.addAgent(2, 1, 0, 'plain', true);
  run(os, 2);

  os.addAgent(3, 2, 0, undefined, true);
  run(os, 5);

  assert.equal(os.characters.get(3)!.seatId, 'chair-4');
  assert.notDeepEqual([h.tileCol, h.tileRow], [4, 4]);
  assert.ok(distance(h, 2, 4) <= HELPER_FOLLOW_RADIUS_TILES);
});

test('after a resync a helper whose seat was taken meanwhile stands by its lead', () => {
  const os = office([2, 14]);
  helper(os, 'a');
  os.detachSubagentsForResync();
  os.addAgent(2, 1, 0, 'chair-14', true);

  const h = helper(os, 'a');
  assert.equal(h.seatId, null);
  assert.ok(distance(h, 2, 4) <= HELPER_FOLLOW_RADIUS_TILES);
  assert.equal(h.matrixEffect, null);
});

test('a layout rebuild while a helper is leaving does not hand it its seat back', () => {
  for (const leave of [
    (os: OfficeState) => os.removeSubagent(1, 'a'),
    (os: OfficeState) => os.removeAllSubagents(1),
  ]) {
    const os = office([2, 6]);
    helper(os, 'a');
    run(os, 2);
    leave(os);
    os.rebuildFromLayout(layoutWithDesks([2, 6]));
    run(os, 2);
    assert.equal(os.seats.get('chair-6')!.assigned, false);
  }
});

test('off, a helper takes its lead’s new look on a resync', () => {
  setOwnSettings({ seatSubagents: false });
  const os = office([2, 6]);
  helper(os, 'a');
  os.detachSubagentsForResync();
  os.syncAgent(1, 5, 0, 'chair-2');
  assert.equal(look(helper(os, 'a')), '5/0');
});

test('a PC a view-only office knows only as busy is not given to a helper', () => {
  const os = office([2, 6, 10]);
  os.pieces.setPanelsInUse(['pc-6']);
  assert.equal(helper(os, 'a').seatId, 'chair-10');
});
