import { findPath, getWalkableTiles, isWalkable } from '../../../../core/src/layout/tileMap.js';
import { spotBeside } from '../../../../core/src/layout/visitSpot.js';
import { pairWorkstations } from '../../../../core/src/layout/workstations.js';
import type { AgentWorktree, LayoutBuildout } from '../../../../core/src/messages.js';
import { chooseLook, type Look } from '../../../../core/src/paletteUtils.js';
import {
  CHARACTER_HIT_HALF_WIDTH,
  CHARACTER_HIT_HEIGHT,
  CHARACTER_SITTING_OFFSET_PX,
  DISMISS_BUBBLE_FAST_FADE_SEC,
  FURNITURE_ANIM_INTERVAL_SEC,
  GREETER_ID,
  INACTIVE_SEAT_TIMER_MIN_SEC,
  INACTIVE_SEAT_TIMER_RANGE_SEC,
  MAX_PET_ID_LENGTH,
  PET_HIT_HALF_WIDTH,
  PET_HIT_HEIGHT,
  WAITING_BUBBLE_DURATION_SEC,
} from '../../constants.js';
import { officeSettings } from '../../settings/settingsStore.js';
import { contextUsedShare } from '../contextGauge.js';
import { activeCatalog, getAnimationFrames, getStateVariant } from '../layout/furnitureCatalog.js';
import {
  createDefaultLayout,
  getBlockedTiles,
  layoutToFurnitureInstances,
  layoutToSeats,
  layoutToTileMap,
} from '../layout/layoutSerializer.js';
import { getPetCount, getPetName } from '../sprites/petSpriteData.js';
import { getLoadedCharacterCount } from '../sprites/spriteData.js';
import type {
  Character,
  FurnitureInstance,
  OfficeLayout,
  Pet,
  PlacedFurniture,
  PlacedPet,
  Seat,
  TileType as TileTypeVal,
} from '../types.js';
import { CharacterState, Direction, PetState, TILE_SIZE } from '../types.js';
import { tickBlink } from './blink.js';
import { BuildoutPlayer } from './buildoutPlayer.js';
import {
  createCharacter,
  restInChair,
  updateCharacter,
  updateHelper,
  updateSeatedHelper,
  updateVisit,
} from './characters.js';
import { GreeterHandoff } from './greeterHandoff.js';
import { advanceMatrixEffect, startMatrixEffect } from './matrixEffectState.js';
import { createPet, updatePet } from './petEntity.js';
import { PiecesController } from './piecesController.js';
import { anchorTile, closestFreeSeat } from './seatPlacement.js';
import { VisitsController } from './visitsController.js';

/** Whether a character must have a chair: a helper takes one only as it starts
 *  (addSubagent), and a departing character is leaving. */
function takesSeat(ch: Character): boolean {
  return !ch.isSubagent && ch.matrixEffect !== 'despawn';
}

type Tile = { col: number; row: number };

function sameMap<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>): boolean {
  return a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
}

/** Score by steps from `from` (Manhattan distance). */
function manhattanFrom(from: Tile): (tile: Tile) => number {
  return (tile) => Math.abs(tile.col - from.col) + Math.abs(tile.row - from.row);
}

/** Score by rings around `home`: the 8 tiles around it before any 2 away, so
 *  helpers surround their lead instead of lining up beside it (a diagonal
 *  neighbour and a tile 2 straight away are equally far in steps). */
function ringsAround(home: Tile): (tile: Tile) => number {
  return (tile) => {
    const dc = Math.abs(tile.col - home.col);
    const dr = Math.abs(tile.row - home.row);
    return Math.max(dc, dr) * 1000 + dc + dr;
  };
}

export class OfficeState {
  layout: OfficeLayout;
  tileMap: TileTypeVal[][];
  seats: Map<string, Seat>;
  /** Seat uid → the uid of the workstation that seat works at (workstations.ts). */
  seatWorkstations: Map<string, string> = new Map();
  /** Piece uid → the declared state it shows in the current furniture instances
   *  (its state rules under pieceFacts); pieces showing their usual sprite are absent. */
  private shownStates: ReadonlyMap<string, string> = new Map();
  blockedTiles: Set<string>;
  furniture: FurnitureInstance[];
  walkableTiles: Array<{ col: number; row: number }>;
  characters: Map<number, Character> = new Map();
  pets: Pet[] = [];
  /** Accumulated time for furniture animation frame cycling */
  furnitureAnimTimer = 0;
  private _selectedAgentId: number | null = null;
  private readonly selectionListeners = new Set<(id: number | null) => void>();
  get selectedAgentId(): number | null {
    return this._selectedAgentId;
  }
  set selectedAgentId(id: number | null) {
    if (this._selectedAgentId === id) return;
    this._selectedAgentId = id;
    for (const listener of this.selectionListeners) listener(id);
  }
  /** Observe selectedAgentId changes. React (the card bars) subscribes so
   *  imperative canvas selection can drive card highlights — everything else
   *  about selection stays out of React state. Returns the unsubscribe. */
  subscribeSelection(listener: (id: number | null) => void): () => void {
    this.selectionListeners.add(listener);
    return () => this.selectionListeners.delete(listener);
  }
  /** What the camera centres on: a followed agent's character, or the piece of
   *  interactive furniture clicked last (centred on as a clicked character is
   *  followed). One at a time; a manual pan or a click anywhere else lets go. */
  cameraTarget: { kind: 'agent'; id: number } | { kind: 'piece'; uid: string } | null = null;
  /** The agent the camera follows, or null. */
  get cameraFollowId(): number | null {
    return this.cameraTarget?.kind === 'agent' ? this.cameraTarget.id : null;
  }
  /** The piece the camera centres on, or null. */
  get cameraPieceUid(): string | null {
    return this.cameraTarget?.kind === 'piece' ? this.cameraTarget.uid : null;
  }
  hoveredAgentId: number | null = null;
  hoveredTile: { col: number; row: number } | null = null;
  /** Maps "parentId:toolId" → sub-agent character ID (negative) */
  subagentIdMap: Map<string, number> = new Map();
  /** Reverse lookup: sub-agent character ID → parent info */
  subagentMeta: Map<number, { parentAgentId: number; parentToolId: string }> = new Map();
  private nextSubagentId = -1;
  /** Where each sub-agent stood when a resync detached it ("parentId:toolId" →
   *  spot). A sub the resync replay re-creates returns there without a spawn
   *  effect; one it doesn't was stale and stays gone. */
  private resyncSubagentSpots = new Map<
    string,
    {
      x: number;
      y: number;
      tileCol: number;
      tileRow: number;
      dir: Character['dir'];
      seatId: string | null;
      palette: number;
      repeat: number;
    }
  >();

  /**
   * directoryName → list of Area labels that Directory belongs to.
   * Populated by useExtensionMessages on `areaMappingsLoaded`. Consulted by
   * `findFreeSeat()` to bias new agents toward seats inside their Directory's Area.
   */
  areaMappings: Record<string, string[]> = {};

  /**
   * The first-run consent greeter, deliberately NOT in `characters`.
   *
   * `characters` means "agents": everything that iterates it — seat
   * assignment, palette diversity, the wander FSM, hit-testing, the seat
   * payload the webview persists — is asking an agent question the greeter has
   * no answer to. Holding it here instead of tagging it with a flag makes
   * every one of those loops correct by default, rather than correct as long
   * as each remembers an `isGreeter` guard. It is drawn because
   * `getCharacters()` appends it, and that is the only place it joins the
   * others.
   */
  greeter: Character | null = null;

  /** World-space point the camera drifts to while the greeter is up
   *  (the Intro's dialog recomputes it every frame: the greeter, centred in what the
   *  dialog leaves of the office). An explicit cameraTarget outranks it. */
  greeterCameraTarget: { x: number; y: number } | null = null;
  /** Latched by a manual pan during the ask: the user took the camera, so the
   *  overlay's per-frame updates stop re-centering. Reset on spawn/despawn. */
  private greeterCameraCancelled = false;
  /** The Intro's camera goes to its first target at once (no drift): the
   *  office opens already centred on the greeter's spot. */
  private greeterCameraSnap = false;
  /** Where the greeter appeared (world px, its feet): what the Intro's camera
   *  stays on, wherever the greeter walks to afterwards. */
  greeterHome: { x: number; y: number } | null = null;

  /** The Buildout playing, if any: drawing reads it (shownLayout, shownTileMap). */
  readonly buildout = new BuildoutPlayer();

  /** Interactive furniture: each piece's facts, state, label and click, and the
   *  piece under a pointer (piecesController.ts). */
  readonly pieces = new PiecesController({
    layout: () => this.layout,
    shownLayout: () => this.shownLayout(),
    furniture: () => this.furniture,
    characters: this.characters,
    seats: () => this.seats,
    seatWorkstations: () => this.seatWorkstations,
    areaMappings: () => this.areaMappings,
    occupiedAt: (x, y) => this.getCharacterAt(x, y) !== null || this.getPetAt(x, y) !== null,
    shellsChanged: () => this.rebuildFurnitureInstances(),
  });

  /** Visits, Message shows and Buildout work: each character's errand stack. */
  readonly visits = new VisitsController({
    characters: this.characters,
    walk: (ch, visit, dt) =>
      this.withOwnSeatUnblocked(ch, () =>
        updateVisit(ch, visit, dt, this.tileMap, this.blockedTiles),
      ),
    spotBeside: (ch, target) =>
      this.withOwnSeatUnblocked(ch, () =>
        spotBeside({ tileMap: this.tileMap, blockedTiles: this.blockedTiles }, target, {
          from: { col: ch.tileCol, row: ch.tileRow },
          taken: this.takenTiles({ except: ch.id, destinations: true }),
        }),
      ),
    sendToSeat: (id) => this.sendToSeat(id),
  });

  /** The greeter becoming the tutorial's Guide: its walk to a seat, then the Guide taking its place. */
  readonly handoff = new GreeterHandoff({
    greeter: () => this.greeter,
    freeSeats: () => [...this.seats].flatMap(([uid, seat]) => (seat.assigned ? [] : [uid])),
    seat: (id) => this.seats.get(id),
    pathTo: (ch, seat) => {
      // The greeter holds no seat: unblock the one it walks to for the query.
      const key = `${seat.seatCol},${seat.seatRow}`;
      const blocked = this.blockedTiles.delete(key);
      const path = findPath(
        ch.tileCol,
        ch.tileRow,
        seat.seatCol,
        seat.seatRow,
        this.tileMap,
        this.blockedTiles,
      );
      if (blocked) this.blockedTiles.add(key);
      return path;
    },
  });
  /** The agent that took the greeter's place (handoff), until the Intro closes:
   *  the camera stays on it. */
  private greeterStandInId: number | null = null;

  setAreaMappings(mappings: Record<string, string[]>): void {
    this.areaMappings = mappings;
  }

  constructor(layout?: OfficeLayout) {
    this.layout = layout || createDefaultLayout();
    this.tileMap = layoutToTileMap(this.layout);
    this.seats = layoutToSeats(this.layout.furniture);
    this.seatWorkstations = pairWorkstations(activeCatalog(), this.seats, this.layout.furniture);
    this.blockedTiles = getBlockedTiles(this.layout.furniture);
    this.furniture = layoutToFurnitureInstances(this.layout.furniture);
    this.walkableTiles = getWalkableTiles(this.tileMap, this.blockedTiles);
    // Pets are built last because they need walkableTiles populated for spawn.
    this.rebuildPetsFromLayout(this.layout);
  }

  /** Rebuild all derived state from a new layout. Reassigns existing characters.
   *  @param shift Optional pixel shift to apply when grid expands left/up */
  rebuildFromLayout(layout: OfficeLayout, shift?: { col: number; row: number }): void {
    // Any layout ends a Buildout under way: what it was building shows at once.
    this.buildout.stop();
    this.layout = layout;
    this.tileMap = layoutToTileMap(layout);
    this.seats = layoutToSeats(layout.furniture);
    this.seatWorkstations = pairWorkstations(activeCatalog(), this.seats, layout.furniture);
    this.blockedTiles = getBlockedTiles(layout.furniture);
    this.rebuildFurnitureInstances();
    this.walkableTiles = getWalkableTiles(this.tileMap, this.blockedTiles);

    // Shift character positions when grid expands left/up
    if (shift && (shift.col !== 0 || shift.row !== 0)) {
      for (const ch of this.characters.values()) {
        ch.tileCol += shift.col;
        ch.tileRow += shift.row;
        ch.x += shift.col * TILE_SIZE;
        ch.y += shift.row * TILE_SIZE;
        // Clear path since tile coords changed
        ch.path = [];
        ch.moveProgress = 0;
      }
    }

    // Shift pet positions when grid expands left/up
    if (shift && (shift.col !== 0 || shift.row !== 0)) {
      for (const pet of this.pets) {
        pet.tileCol += shift.col;
        pet.tileRow += shift.row;
        pet.x += shift.col * TILE_SIZE;
        pet.y += shift.row * TILE_SIZE;
        pet.path = [];
        pet.moveProgress = 0;
      }
    }

    // Reassign characters to new seats, preserving existing assignments when possible
    for (const seat of this.seats.values()) {
      seat.assigned = false;
    }

    // First pass: try to keep characters at their existing seats
    for (const ch of this.characters.values()) {
      if (ch.seatId && this.seats.has(ch.seatId)) {
        const seat = this.seats.get(ch.seatId)!;
        if (!seat.assigned) {
          seat.assigned = true;
          const inGrid =
            ch.tileCol >= 0 &&
            ch.tileCol < layout.cols &&
            ch.tileRow >= 0 &&
            ch.tileRow < layout.rows;
          if (ch.errands?.length && inGrid) {
            // Away on a visit: keep it there; it re-paths on the new layout.
            ch.path = [];
            ch.moveProgress = 0;
            continue;
          }
          // Snap character to seat position
          ch.tileCol = seat.seatCol;
          ch.tileRow = seat.seatRow;
          const cx = seat.seatCol * TILE_SIZE + TILE_SIZE / 2;
          const cy = seat.seatRow * TILE_SIZE + TILE_SIZE / 2;
          ch.x = cx;
          ch.y = cy;
          ch.dir = seat.facingDir;
          continue;
        }
      }
      ch.seatId = null; // will be reassigned below
    }

    // Second pass: assign remaining characters to free seats
    for (const ch of this.characters.values()) {
      if (ch.seatId || !takesSeat(ch)) continue;
      const seatId = this.findFreeSeat(ch.directoryName) ?? this.seatFromHelper();
      if (seatId) {
        this.seats.get(seatId)!.assigned = true;
        ch.seatId = seatId;
        const seat = this.seats.get(seatId)!;
        ch.tileCol = seat.seatCol;
        ch.tileRow = seat.seatRow;
        ch.x = seat.seatCol * TILE_SIZE + TILE_SIZE / 2;
        ch.y = seat.seatRow * TILE_SIZE + TILE_SIZE / 2;
        ch.dir = seat.facingDir;
      }
    }

    // Relocate any characters that ended up outside bounds or on non-walkable tiles
    for (const ch of this.characters.values()) {
      if (ch.seatId) continue; // seated characters are fine
      if (
        ch.tileCol < 0 ||
        ch.tileCol >= layout.cols ||
        ch.tileRow < 0 ||
        ch.tileRow >= layout.rows
      ) {
        this.relocateCharacterToWalkable(ch);
      }
    }

    // Relocate any pets that ended up outside bounds or on non-walkable tiles
    for (const pet of this.pets) {
      if (
        pet.tileCol < 0 ||
        pet.tileCol >= layout.cols ||
        pet.tileRow < 0 ||
        pet.tileRow >= layout.rows ||
        !isWalkable(pet.tileCol, pet.tileRow, this.tileMap, this.blockedTiles)
      ) {
        if (this.walkableTiles.length > 0) {
          const spawn = this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)];
          pet.tileCol = spawn.col;
          pet.tileRow = spawn.row;
          pet.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
          pet.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
          pet.path = [];
          pet.moveProgress = 0;
          pet.state = PetState.IDLE;
          pet.frame = 0;
          pet.frameTimer = 0;
          pet.followTargetId = null;
        }
      }
    }

    // Reconcile pets against the layout roster (handles editor add/remove)
    this.rebuildPetsFromLayout(layout);

    this.keepGreeterStanding(shift);
  }

  /**
   * The Intro's greeter through a layout change while it is up (another tab's
   * save, an agent's edit over the MCP, an import): it moves with a grid grown
   * left or up, and where its tile is no longer floor it can stand on (a wall,
   * furniture, void, gone from the grid) or a character now stands there, it
   * steps to the free walkable tile closest to it, and the Intro's camera
   * follows. A greeter walking to a seat for the tutorial re-paths on its own.
   */
  private keepGreeterStanding(shift?: { col: number; row: number }): void {
    const ch = this.greeter;
    if (!ch) return;
    if (shift && (shift.col !== 0 || shift.row !== 0)) {
      ch.tileCol += shift.col;
      ch.tileRow += shift.row;
      ch.x += shift.col * TILE_SIZE;
      ch.y += shift.row * TILE_SIZE;
      ch.path = [];
      ch.moveProgress = 0;
      if (this.greeterHome) {
        this.greeterHome = {
          x: this.greeterHome.x + shift.col * TILE_SIZE,
          y: this.greeterHome.y + shift.row * TILE_SIZE,
        };
      }
    }
    if (ch.path.length > 0) return;
    const here = `${ch.tileCol},${ch.tileRow}`;
    const standable =
      this.walkableTiles.some((t) => t.col === ch.tileCol && t.row === ch.tileRow) &&
      !this.takenTiles({}).has(here);
    if (standable) return;
    const spot = this.closestFreeWalkableTile(ch.tileCol, ch.tileRow);
    if (!spot) return;
    ch.tileCol = spot.col;
    ch.tileRow = spot.row;
    ch.x = spot.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spot.row * TILE_SIZE + TILE_SIZE / 2;
    ch.moveProgress = 0;
    this.greeterHome = { x: ch.x, y: ch.y };
  }

  /** Move a character to a random walkable tile */
  private relocateCharacterToWalkable(ch: Character): void {
    if (this.walkableTiles.length === 0) return;
    const spawn = this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)];
    ch.tileCol = spawn.col;
    ch.tileRow = spawn.row;
    ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
    ch.path = [];
    ch.moveProgress = 0;
  }

  getLayout(): OfficeLayout {
    return this.layout;
  }

  /** Get the blocked-tile key for a character's own seat, or null */
  private ownSeatKey(ch: Character): string | null {
    if (!ch.seatId) return null;
    const seat = this.seats.get(ch.seatId);
    if (!seat) return null;
    return `${seat.seatCol},${seat.seatRow}`;
  }

  /** Temporarily unblock a character's own seat, run fn, then re-block */
  private withOwnSeatUnblocked<T>(ch: Character, fn: () => T): T {
    const key = this.ownSeatKey(ch);
    if (key) this.blockedTiles.delete(key);
    const result = fn();
    if (key) this.blockedTiles.add(key);
    return result;
  }

  /**
   * The free seats a new agent may be given: every unassigned seat, except those
   * whose workstation has a live PC shell (the user works there) while any other
   * seat is free. Only the office's own picks go through this; a seat asked for
   * by name (a resume's, launch_agent's) or assigned by hand ignores it.
   */
  private seatChoices(): string[] {
    const free: string[] = [];
    const shared: string[] = [];
    for (const [uid, seat] of this.seats) {
      if (seat.assigned) continue;
      const piece = this.seatWorkstations.get(uid);
      (piece !== undefined && this.pieces.hasShell(piece) ? shared : free).push(uid);
    }
    return free.length > 0 ? free : shared;
  }

  /** The free seat closest to a tile (teammates beside their lead), by seatChoices. */
  private closestSeatChoice(col: number, row: number): string | null {
    const choices = new Set(this.seatChoices());
    return closestFreeSeat(this.seats, col, row, (uid) => choices.has(uid));
  }

  /** A starting helper's look: its lead's, or with `seatSubagents` on a character no
   *  one here wears (a repeat once the whole cast is in). Picked by its tool id, so a
   *  reload picks the same one while the same agents are in. */
  private helperLook(lead: Character | undefined, toolId: string): Look {
    if (!officeSettings().seatSubagents) {
      return { palette: lead?.palette ?? 0, repeat: lead?.repeat ?? 0 };
    }
    let hash = 0;
    for (const c of toolId) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    return chooseLook({
      paletteCount: getLoadedCharacterCount(),
      worn: [...this.characters.values()],
      random: () => hash / 2 ** 32,
    });
  }

  /** The free workstation seat closest to `home` for a starting helper, or null:
   *  the setting is off, or every PC is taken (one with a PC shell open is). */
  private helperSeat(home: Tile): string | null {
    if (!officeSettings().seatSubagents) return null;
    return closestFreeSeat(this.seats, home.col, home.row, (uid) => {
      const piece = this.seatWorkstations.get(uid);
      return piece !== undefined && !this.pieces.panelInUse(piece);
    });
  }

  /** Take back a helper's seat for an agent when no other is free; the helper
   *  goes to stand by its lead. Null when no helper has one. */
  private seatFromHelper(): string | null {
    for (const ch of this.characters.values()) {
      if (!ch.isSubagent || !ch.seatId) continue;
      const seatId = ch.seatId;
      ch.seatId = null;
      this.seats.get(seatId)!.assigned = false;
      return seatId;
    }
    return null;
  }

  /** Find the area label assigned to a seat's tile, or null. Public for e2e
   *  observability (getAgentSeats hook reads a seated agent's area). */
  seatZone(uid: string): string | null {
    const seat = this.seats.get(uid);
    if (!seat) return null;
    const tiles = this.layout.areaTiles;
    if (!tiles || tiles.length === 0) return null;
    const idx = seat.seatRow * this.layout.cols + seat.seatCol;
    if (idx < 0 || idx >= tiles.length) return null;
    return tiles[idx] ?? null;
  }

  /**
   * Random-pick a seat from a candidate list, biased toward seats that have a
   * PC of their own (see workstations.ts). Returns null when the list is empty.
   */
  private pickFromSeats(seatUids: string[]): string | null {
    if (seatUids.length === 0) return null;
    const pcSeats: string[] = [];
    const otherSeats: string[] = [];
    for (const uid of seatUids) {
      const seat = this.seats.get(uid);
      if (!seat) continue;
      if (this.seatWorkstations.has(uid)) {
        pcSeats.push(uid);
      } else {
        otherSeats.push(uid);
      }
    }
    if (pcSeats.length > 0) return pcSeats[Math.floor(Math.random() * pcSeats.length)];
    if (otherSeats.length > 0) return otherSeats[Math.floor(Math.random() * otherSeats.length)];
    return null;
  }

  /**
   * 3-stage seat picker for top-level agents.
   *
   *   Stage 1: If `directoryName` is given and `areaMappings[directoryName]` lists
   *            Area labels, prefer free seats whose tile is labeled with one
   *            of those areas.
   *   Stage 2: Prefer free seats whose tile has NO area label (unzoned).
   *   Stage 3: Any free seat.
   *
   * Each stage routes through `pickFromSeats` for the PC-bias rule, over
   * `seatChoices` (a seat at a PC with a live PC shell only once no other is
   * free). Returns null only when every seat is already occupied. Passing `undefined`
   * preserves pre-Areas single-stage behavior (skips Stage 1; Stage 2 picks
   * unzoned seats from a layout without `areaTiles`, which is every seat).
   */
  private findFreeSeat(directoryName?: string): string | null {
    const freeSeats = this.seatChoices();
    if (freeSeats.length === 0) return null;

    const areaLabels = directoryName ? this.areaMappings[directoryName] : undefined;

    // Stage 1 — in-area seats for the Directory's mapped Area labels.
    if (areaLabels && areaLabels.length > 0) {
      const wanted = new Set(areaLabels);
      const inArea = freeSeats.filter((uid) => {
        const label = this.seatZone(uid);
        return label !== null && wanted.has(label);
      });
      const pick = this.pickFromSeats(inArea);
      if (pick) return pick;
    }

    // Stage 2 — unzoned seats (no area label, or layout has no areas at all).
    const unzoned = freeSeats.filter((uid) => this.seatZone(uid) === null);
    const pick2 = this.pickFromSeats(unzoned);
    if (pick2) return pick2;

    // Stage 3 — any free seat.
    return this.pickFromSeats(freeSeats);
  }

  /** The way a lead's sub-agents face: its seat's way (how it sits to work),
   *  or, seatless, its own. Not its walking direction while it wanders, or
   *  its helpers would spin with every step. */
  private helperFacing(lead: Character | undefined): Direction | null {
    if (!lead) return null;
    const seat = lead.seatId ? this.seats.get(lead.seatId) : undefined;
    return seat ? seat.facingDir : lead.dir;
  }

  /** Tiles taken, as `col,row` keys: every character's tile, except
   *  character `except`'s; with `destinations`, the tile each is walking to
   *  too; and `plus`, when given. */
  private takenTiles(opts: { except?: number; destinations?: boolean; plus?: Tile }): Set<string> {
    const taken = new Set<string>();
    if (opts.plus) taken.add(`${opts.plus.col},${opts.plus.row}`);
    for (const ch of this.characters.values()) {
      if (ch.id === opts.except) continue;
      taken.add(`${ch.tileCol},${ch.tileRow}`);
      if (!opts.destinations) continue;
      const end = ch.path[ch.path.length - 1];
      if (end) taken.add(`${end.col},${end.row}`);
    }
    return taken;
  }

  /** The walkable tile not in `taken` with the lowest `score`, or null. The
   *  first one found wins a tie. */
  private closestTile(taken: Set<string>, score: (tile: Tile) => number): Tile | null {
    let best: Tile | null = null;
    let bestScore = Infinity;
    for (const tile of this.walkableTiles) {
      if (taken.has(`${tile.col},${tile.row}`)) continue;
      const d = score(tile);
      if (d < bestScore) {
        best = tile;
        bestScore = d;
      }
    }
    return best;
  }

  /** Closest walkable tile to (col,row) not occupied by another character, or null. */
  private closestFreeWalkableTile(col: number, row: number): Tile | null {
    return this.closestTile(this.takenTiles({}), manhattanFrom({ col, row }));
  }

  /** The free walkable tile closest to `home` (the lead's seat) for helper
   *  `ch`: not `home` itself, and not one another character stands on or is
   *  walking to. */
  private helperSpot(ch: Character, home: Tile): Tile | null {
    return this.closestTile(
      this.takenTiles({ except: ch.id, destinations: true, plus: home }),
      ringsAround(home),
    );
  }

  addAgent(
    id: number,
    preferredPalette?: number,
    preferredRepeat?: number,
    preferredSeatId?: string,
    skipSpawnEffect?: boolean,
    directoryName?: string,
    nearAgentId?: number,
  ): void {
    if (this.characters.has(id)) return;

    let palette: number;
    let repeat: number;
    if (preferredPalette !== undefined) {
      palette = preferredPalette;
      repeat = preferredRepeat ?? 0;
    } else {
      // The server gave no look (core chooseLook: a random character, a repeat
      // only once the whole cast is in).
      const worn = [...this.characters.values()].filter((ch) => !ch.isSubagent);
      ({ palette, repeat } = chooseLook({ paletteCount: getLoadedCharacterCount(), worn }));
    }

    // Try preferred seat first, then (for teammates) the seat closest to the
    // anchor agent, then any free seat. anchorTile resolves to the anchor's SEAT
    // (stable from creation) rather than its live tile, so a teammate placed while
    // the lead is still walking to its seat still clusters around the final seat.
    const anchor = nearAgentId !== undefined ? this.characters.get(nearAgentId) : undefined;
    const anchorAt = anchorTile(anchor, this.seats);
    let seatId: string | null = null;
    if (preferredSeatId && this.seats.has(preferredSeatId)) {
      const seat = this.seats.get(preferredSeatId)!;
      if (!seat.assigned) {
        seatId = preferredSeatId;
      }
    }
    if (!seatId && anchorAt) {
      seatId = this.closestSeatChoice(anchorAt.col, anchorAt.row);
    }
    if (!seatId) {
      seatId = this.findFreeSeat(directoryName) ?? this.seatFromHelper();
    }

    let ch: Character;
    if (seatId) {
      const seat = this.seats.get(seatId)!;
      seat.assigned = true;
      ch = createCharacter(id, palette, seatId, seat, repeat);
    } else {
      // No seats — teammates spawn beside their anchor, others at a random walkable tile
      let spawn = anchorAt ? this.closestFreeWalkableTile(anchorAt.col, anchorAt.row) : null;
      if (!spawn) {
        spawn =
          this.walkableTiles.length > 0
            ? this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)]
            : { col: 1, row: 1 };
      }
      ch = createCharacter(id, palette, null, null, repeat);
      ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
      ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
      ch.tileCol = spawn.col;
      ch.tileRow = spawn.row;
    }

    if (directoryName) {
      ch.directoryName = directoryName;
    }
    if (!skipSpawnEffect) {
      startMatrixEffect(ch, 'spawn');
    }
    this.characters.set(id, ch);
  }

  // ── Greeter ───────────────────────────────────────────────────
  // The Intro is diegetic: a character (Byte, by id: see greeterPalette) stands in the middle of
  // the office and "speaks" the tour through a DOM dialog box
  // (IntroDialog). It is not an agent — see the `greeter` field.

  /** Spawn the greeter in the middle of the office: the centre of the box
   *  round its walkable tiles, falling
   *  back to the closest walkable tile when that is a seat, furniture,
   *  a wall, or VOID (seat tiles are in blockedTiles, so closestFreeWalkableTile
   *  covers every one of those). Idempotent; a remount mid-despawn (StrictMode)
   *  revives it. */
  spawnGreeter(): void {
    this.greeterCameraCancelled = false;
    this.greeterCameraSnap = true;
    this.greeterStandInId = null;
    if (this.greeter) {
      if (this.greeter.matrixEffect === 'despawn') startMatrixEffect(this.greeter, 'spawn');
      return;
    }
    // The middle of the floor, not of the grid: a layout may keep rows of
    // void around its rooms.
    let [minCol, maxCol, minRow, maxRow] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const tile of this.walkableTiles) {
      minCol = Math.min(minCol, tile.col);
      maxCol = Math.max(maxCol, tile.col);
      minRow = Math.min(minRow, tile.row);
      maxRow = Math.max(maxRow, tile.row);
    }
    const spawn = this.closestFreeWalkableTile(
      Math.floor((minCol + maxCol + 1) / 2),
      Math.floor((minRow + maxRow + 1) / 2),
    );
    if (!spawn) return; // no walkable tile — the dialog speaks with no character
    const ch = createCharacter(GREETER_ID, 0, null, null, 0);
    ch.isGreeter = true;
    ch.state = CharacterState.IDLE;
    ch.isActive = false;
    ch.dir = Direction.DOWN;
    ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
    ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
    ch.tileCol = spawn.col;
    ch.tileRow = spawn.row;
    startMatrixEffect(ch, 'spawn');
    this.greeter = ch;
    this.greeterHome = { x: ch.x, y: ch.y };
  }

  /** Dress the greeter as a cast character (IntroDialog picks which). */
  setGreeterPalette(palette: number): void {
    if (this.greeter) this.greeter.palette = palette;
  }

  /** Start the greeter's despawn effect and release the greeter camera. The
   *  character is dropped once the effect finishes (see update()).
   *  Idempotent — every close path (answer, Escape, hooksStatus) funnels here. */
  despawnGreeter(): void {
    this.greeterCameraTarget = null;
    this.greeterCameraCancelled = false;
    this.greeterStandInId = null;
    this.handoff.cancel();
    if (!this.greeter || this.greeter.matrixEffect === 'despawn') return;
    startMatrixEffect(this.greeter, 'despawn');
  }

  /** An agent the server announced joins the office. The tutorial's agent
   *  (`nickname`), where this office's greeter sat for it, takes its seat and
   *  its place: no spawn effect, one character throughout. */
  addJoiningAgent(
    id: number,
    palette: number | undefined,
    repeat: number | undefined,
    seatId: string | undefined,
    directoryName: string | undefined,
    nickname: string | undefined,
  ): void {
    const taken = this.handoff.claim(nickname);
    this.addAgent(
      id,
      palette,
      repeat,
      taken ?? seatId,
      taken !== null ? true : undefined,
      directoryName,
    );
    if (taken !== null) this.replaceGreeterWith(id);
  }

  /** The tutorial's agent joined where the greeter sat for it (handoff.claim):
   *  it takes the greeter's place and pose, and the greeter is gone, with no
   *  effect either way. */
  replaceGreeterWith(id: number): void {
    const ch = this.characters.get(id);
    const greeter = this.greeter;
    if (!ch || !greeter) return;
    ch.x = greeter.x;
    ch.y = greeter.y;
    ch.tileCol = greeter.tileCol;
    ch.tileRow = greeter.tileRow;
    ch.dir = greeter.dir;
    ch.state = greeter.state;
    ch.path = greeter.path;
    ch.moveProgress = greeter.moveProgress;
    // Seated, it rests in the chair as an agent arriving there would. At rest,
    // not mid-turn: its first idle status is then no turn ending, which would
    // stand it up at once; its first turn has it typing where it sits.
    if (ch.state === CharacterState.TYPE) {
      ch.isActive = false;
      restInChair(ch);
    }
    this.greeter = null;
    this.greeterStandInId = id;
  }

  /** The Intro's speaker: the greeter, or the agent that took its place. */
  greeterAnchor(): Character | null {
    if (this.greeter) return this.greeter;
    return this.greeterStandInId === null
      ? null
      : (this.characters.get(this.greeterStandInId) ?? null);
  }

  /** Per-frame update from the Intro's dialog; ignored once the user panned. */
  setGreeterCameraTarget(p: { x: number; y: number }): void {
    if (!this.greeterCameraCancelled) this.greeterCameraTarget = p;
  }

  /** Whether the camera should jump to the greeter target (true once per
   *  spawn: the first frame it is applied), rather than drift there. */
  takeGreeterCameraSnap(): boolean {
    const snap = this.greeterCameraSnap;
    this.greeterCameraSnap = false;
    return snap;
  }

  /** Manual pan during the ask: stop re-centering until the next spawn. */
  cancelGreeterCamera(): void {
    this.greeterCameraTarget = null;
    this.greeterCameraCancelled = true;
  }

  /** Every manual pan (mouse, wheel, touch) takes the camera back from both
   *  automatic drivers: character follow and the greeter's ask. */
  breakCameraFollow(): void {
    this.clearCameraTarget();
    this.cancelGreeterCamera();
  }

  /** Have the camera follow an agent's character (letting go of any piece). */
  followAgent(id: number): void {
    this.cameraTarget = { kind: 'agent', id };
  }

  /** The camera follows nothing (the greeter's point, if any, takes over). */
  clearCameraTarget(): void {
    this.cameraTarget = null;
  }

  /** Select an agent's character and have the camera follow it — what a card
   *  tap does to the office. No-op for an agent with no character. */
  selectAndFollow(id: number): void {
    if (!this.characters.has(id)) return;
    this.selectedAgentId = id;
    this.followAgent(id);
  }

  /** Have the camera centre on a piece of furniture — what a click on one does to
   *  the office, as it does on a clicked character: the piece counterpart of
   *  selectAndFollow, so no character stays selected or followed. */
  followPiece(uid: string): void {
    this.selectedAgentId = null;
    this.cameraTarget = { kind: 'piece', uid };
  }

  /** Keep agent `id` out of sight, its spawn effect waiting (an agent another
   *  launched: it appears as its launcher reaches its seat). */
  holdSpawn(id: number): void {
    const ch = this.characters.get(id);
    if (ch && ch.matrixEffect === 'spawn') ch.spawnHeld = true;
  }

  /** Let a held agent appear: its spawn effect plays from the start. */
  releaseSpawn(id: number): void {
    const ch = this.characters.get(id);
    if (ch) ch.spawnHeld = false;
  }

  /** The agent that owns `id`'s terminal: a sub-agent's parent, else itself. */
  terminalOwnerOf(id: number): number {
    return this.subagentMeta.get(id)?.parentAgentId ?? id;
  }

  removeAgent(id: number): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    this.visits.forget(id);
    if (ch.matrixEffect === 'despawn') return; // already despawning
    // Give the seat up at once: a departing character holds none, so nothing
    // (a layout rebuild included) can mark it taken again during the effect.
    if (ch.seatId) {
      const seat = this.seats.get(ch.seatId);
      if (seat) seat.assigned = false;
      ch.seatId = null;
    }
    this.forgetSelection(id);
    // Never shown (its launcher was still on its way): it just goes.
    if (ch.spawnHeld) {
      this.characters.delete(id);
      return;
    }
    // Start despawn animation instead of immediate delete
    startMatrixEffect(ch, 'despawn');
    ch.bubbleType = null;
  }

  /** Stop selecting and following a character that is leaving. */
  private forgetSelection(id: number): void {
    if (this.selectedAgentId === id) this.selectedAgentId = null;
    if (this.cameraFollowId === id) this.cameraTarget = null;
  }

  /** The seat paired with a workstation piece (the chair in front of a PC), or null. */
  seatOfPiece(pieceUid: string): string | null {
    for (const [seatId, piece] of this.seatWorkstations) {
      if (piece === pieceUid) return seatId;
    }
    return null;
  }

  /** Find seat uid at a given tile position, or null */
  getSeatAtTile(col: number, row: number): string | null {
    for (const [uid, seat] of this.seats) {
      if (seat.seatCol === col && seat.seatRow === row) return uid;
    }
    return null;
  }

  /** Give an agent the server's look and seat (a reconnect's snapshot). The
   *  seat is taken only when it exists and no one else sits there. */
  syncAgent(agentId: number, palette?: number, repeat?: number, seatId?: string): void {
    const ch = this.characters.get(agentId);
    if (!ch) return;
    if (palette !== undefined) {
      ch.palette = palette;
      ch.repeat = repeat ?? 0;
    }
    if (seatId !== undefined && seatId !== ch.seatId) {
      const seat = this.seats.get(seatId);
      if (seat && !seat.assigned) this.reassignSeat(agentId, seatId);
    }
  }

  /** Give an agent the Worktree it runs in (or none); its sub-agents wear it too. */
  setAgentWorktree(agentId: number, worktree: AgentWorktree | undefined): void {
    for (const ch of this.characters.values()) {
      if (ch.id === agentId || (ch.isSubagent && ch.parentAgentId === agentId)) {
        ch.worktree = worktree;
      }
    }
  }

  /** Give an agent its Nickname (or none). */
  setAgentNickname(agentId: number, nickname: string | undefined): void {
    const ch = this.characters.get(agentId);
    if (ch) ch.nickname = nickname;
  }

  /** Give an agent a new look (its character moved in the list); its sub-agents wearing
   *  its old one (helperLook) change with it. */
  setAgentLook(agentId: number, palette: number, repeat: number): void {
    const old = this.characters.get(agentId);
    if (!old) return;
    const { palette: oldPalette, repeat: oldRepeat } = old;
    for (const ch of this.characters.values()) {
      const copies =
        ch.isSubagent &&
        ch.parentAgentId === agentId &&
        ch.palette === oldPalette &&
        ch.repeat === oldRepeat;
      if (ch.id === agentId || copies) {
        ch.palette = palette;
        ch.repeat = repeat;
      }
    }
  }

  /** Reassign an agent from their current seat to a new seat */
  reassignSeat(agentId: number, seatId: string): void {
    const ch = this.characters.get(agentId);
    if (!ch) return;
    // Unassign old seat
    if (ch.seatId) {
      const old = this.seats.get(ch.seatId);
      if (old) old.assigned = false;
    }
    // Assign new seat
    const seat = this.seats.get(seatId);
    if (!seat || seat.assigned) return;
    seat.assigned = true;
    ch.seatId = seatId;
    // Pathfind to new seat (unblock own seat tile for this query)
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, seat.seatCol, seat.seatRow, this.tileMap, this.blockedTiles),
    );
    if (path.length > 0) {
      ch.path = path;
      ch.moveProgress = 0;
      ch.state = CharacterState.WALK;
      ch.frame = 0;
      ch.frameTimer = 0;
    } else {
      // Already at seat or no path — sit down
      ch.state = CharacterState.TYPE;
      ch.dir = seat.facingDir;
      ch.frame = 0;
      ch.frameTimer = 0;
      if (!ch.isActive) {
        ch.seatTimer = INACTIVE_SEAT_TIMER_MIN_SEC + Math.random() * INACTIVE_SEAT_TIMER_RANGE_SEC;
      }
    }
  }

  /**
   * Move a just-linked teammate to the free seat closest to its lead, so teams
   * cluster. Only moves when that seat is strictly closer than the teammate's
   * current one — a teammate created as a plain external agent (seated by an
   * arbitrary findFreeSeat) and tagged as a teammate only after tag discovery
   * would otherwise keep its arbitrary seat, unlike an inline teammate seated
   * next to the lead at creation.
   */
  private reseatNextToLead(teammateId: number, leadId: number): void {
    const teammate = this.characters.get(teammateId);
    const lead = this.characters.get(leadId);
    if (!teammate || !lead) return;
    const anchorAt = anchorTile(lead, this.seats);
    if (!anchorAt) return;
    const target = this.closestSeatChoice(anchorAt.col, anchorAt.row);
    if (!target || target === teammate.seatId) return;
    const targetSeat = this.seats.get(target)!;
    const targetDist =
      Math.abs(targetSeat.seatCol - anchorAt.col) + Math.abs(targetSeat.seatRow - anchorAt.row);
    const currentSeat = teammate.seatId ? this.seats.get(teammate.seatId) : undefined;
    const currentDist = currentSeat
      ? Math.abs(currentSeat.seatCol - anchorAt.col) + Math.abs(currentSeat.seatRow - anchorAt.row)
      : Infinity;
    if (targetDist < currentDist) {
      this.reassignSeat(teammateId, target);
    }
  }

  /** Send an agent back to their currently assigned seat */
  sendToSeat(agentId: number): void {
    const ch = this.characters.get(agentId);
    if (!ch || !ch.seatId) return;
    this.visits.drop(ch); // the user's word ends a visit (a Message show too)
    const seat = this.seats.get(ch.seatId);
    if (!seat) return;
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, seat.seatCol, seat.seatRow, this.tileMap, this.blockedTiles),
    );
    if (path.length > 0) {
      ch.path = path;
      ch.moveProgress = 0;
      ch.state = CharacterState.WALK;
      ch.frame = 0;
      ch.frameTimer = 0;
    } else {
      // Already at seat — sit down
      ch.state = CharacterState.TYPE;
      ch.dir = seat.facingDir;
      ch.frame = 0;
      ch.frameTimer = 0;
      if (!ch.isActive) {
        ch.seatTimer = INACTIVE_SEAT_TIMER_MIN_SEC + Math.random() * INACTIVE_SEAT_TIMER_RANGE_SEC;
      }
    }
  }

  /** Walk an agent to an arbitrary walkable tile (right-click command) */
  walkToTile(agentId: number, col: number, row: number): boolean {
    const ch = this.characters.get(agentId);
    if (!ch || ch.isSubagent) return false;
    if (!isWalkable(col, row, this.tileMap, this.blockedTiles)) {
      // Also allow walking to own seat tile (blocked for others but not self)
      const key = this.ownSeatKey(ch);
      if (!key || key !== `${col},${row}`) return false;
    }
    const path = this.withOwnSeatUnblocked(ch, () =>
      findPath(ch.tileCol, ch.tileRow, col, row, this.tileMap, this.blockedTiles),
    );
    if (path.length === 0) return false;
    this.visits.drop(ch); // the user's word ends a visit (a Message show too)
    ch.path = path;
    ch.moveProgress = 0;
    ch.state = CharacterState.WALK;
    ch.frame = 0;
    ch.frameTimer = 0;
    return true;
  }

  /**
   * Apply an agent's layout edit as a Buildout (`layoutLoaded.buildout`): the
   * office takes `layout` at once (state, seats, walking — the edit is saved
   * already), and SHOWS it building in from `origin` (buildout.ts: changes one
   * by one outward, removals in matrix rain, within BUILDOUT_MAX_SEC), diffed
   * against the layout it held until now — so an edit arriving mid-buildout
   * builds from the last one's result. The builder's character, when this
   * office shows it, walks to a spot beside the origin, faces it and works
   * there for the build's length (after it gets there), then goes back to its
   * desk; the build never waits for the walk. An edit with nothing visible to
   * build (Areas only) just applies.
   */
  startBuildout(
    layout: OfficeLayout,
    buildout: LayoutBuildout,
    shift?: { col: number; row: number },
  ): void {
    const before = this.layout;
    this.rebuildFromLayout(layout, shift);
    const plan = this.buildout.start(before, layout, buildout.origin, shift);
    if (!plan) return;
    this.rebuildFurnitureInstances();
    this.visits.sendBuilder(buildout.agentId, plan.origin, plan.duration);
  }

  /** The layout as the office draws it now: the Buildout's frame, else the layout. */
  shownLayout(): OfficeLayout {
    return this.buildout.layout() ?? this.layout;
  }

  /** The tile map as the office draws it now (shownLayout's). */
  shownTileMap(): TileTypeVal[][] {
    return this.buildout.tileMap() ?? this.tileMap;
  }

  /** Create a sub-agent character (helperLook): at a free PC of its own (helperSeat),
   *  else beside its parent. Returns the sub-agent ID. */
  addSubagent(parentAgentId: number, parentToolId: string): number {
    const key = `${parentAgentId}:${parentToolId}`;
    if (this.subagentIdMap.has(key)) return this.subagentIdMap.get(key)!;

    const id = this.nextSubagentId--;
    const parentCh = this.characters.get(parentAgentId);
    const spot = this.resyncSubagentSpots.get(key);
    const { palette, repeat } =
      spot && officeSettings().seatSubagents ? spot : this.helperLook(parentCh, parentToolId);

    const home = anchorTile(parentCh, this.seats) ?? { col: 0, row: 0 };
    // One a resync re-creates keeps its seat, or keeps standing.
    const seatId = spot ? spot.seatId : this.helperSeat(home);
    const seat = seatId ? this.seats.get(seatId) : undefined;
    const ownSeat = seat && !seat.assigned ? seat : null;

    // Without a seat, spawn on the free walkable tile closest to the parent's seat
    // (or to the parent, when it has none) — where the helper will stay.
    let spawn = home;
    if (this.walkableTiles.length > 0) {
      spawn =
        this.closestTile(this.takenTiles({ plus: home }), ringsAround(home)) ??
        this.walkableTiles[0];
    }

    const ch = createCharacter(id, palette, ownSeat && seatId, ownSeat, repeat);
    if (ownSeat) {
      ownSeat.assigned = true;
    } else {
      ch.x = spawn.col * TILE_SIZE + TILE_SIZE / 2;
      ch.y = spawn.row * TILE_SIZE + TILE_SIZE / 2;
      ch.tileCol = spawn.col;
      ch.tileRow = spawn.row;
      // Face the same direction as the parent agent
      ch.dir = this.helperFacing(parentCh) ?? ch.dir;
    }
    ch.isSubagent = true;
    ch.parentAgentId = parentAgentId;
    // A sub-agent works on its parent's branch: same Worktree marker.
    ch.worktree = parentCh?.worktree;
    if (spot) {
      // Re-created by a resync replay: it never left, so no spawn effect.
      this.resyncSubagentSpots.delete(key);
      // It stood there: back to its spot. A seated one is in its seat already, or
      // beside its lead if someone took that seat meanwhile.
      if (!spot.seatId) {
        const { x, y, tileCol, tileRow, dir } = spot;
        Object.assign(ch, { x, y, tileCol, tileRow, dir });
      }
    } else {
      startMatrixEffect(ch, 'spawn');
    }
    this.characters.set(id, ch);

    this.subagentIdMap.set(key, id);
    this.subagentMeta.set(id, { parentAgentId, parentToolId });
    return id;
  }

  /** Remove a specific sub-agent character and free its seat */
  removeSubagent(parentAgentId: number, parentToolId: string): void {
    const key = `${parentAgentId}:${parentToolId}`;
    const id = this.subagentIdMap.get(key);
    if (id === undefined) return;

    const ch = this.characters.get(id);
    if (ch) {
      if (ch.matrixEffect === 'despawn') {
        // Already despawning — just clean up maps
        this.subagentIdMap.delete(key);
        this.subagentMeta.delete(id);
        return;
      }
      if (ch.seatId) {
        const seat = this.seats.get(ch.seatId);
        if (seat) seat.assigned = false;
        ch.seatId = null;
      }
      // Start despawn animation — keep character in map for rendering
      startMatrixEffect(ch, 'despawn');
      ch.bubbleType = null;
    }
    // Clean up tracking maps immediately so keys don't collide
    this.subagentIdMap.delete(key);
    this.subagentMeta.delete(id);
    this.forgetSelection(id);
  }

  /**
   * Drop every sub-agent at once, without despawn effects, ahead of a resync
   * snapshot. The snapshot replays the spawns that are still live, and each
   * comes back on the spot it left (see addSubagent); the rest were missed
   * clears and don't return.
   */
  detachSubagentsForResync(): void {
    this.resyncSubagentSpots.clear();
    for (const [key, id] of this.subagentIdMap) {
      const ch = this.characters.get(id);
      if (ch && ch.matrixEffect !== 'despawn') {
        const { x, y, tileCol, tileRow, dir, seatId, palette, repeat } = ch;
        this.resyncSubagentSpots.set(key, {
          x,
          y,
          tileCol,
          tileRow,
          dir,
          seatId,
          palette,
          repeat,
        });
      }
      if (ch?.seatId) {
        const seat = this.seats.get(ch.seatId);
        if (seat) seat.assigned = false;
      }
      this.characters.delete(id);
      this.forgetSelection(id);
    }
    this.subagentIdMap.clear();
    this.subagentMeta.clear();
  }

  /** Remove all sub-agents belonging to a parent agent */
  removeAllSubagents(parentAgentId: number): void {
    const toRemove: string[] = [];
    for (const [key, id] of this.subagentIdMap) {
      const meta = this.subagentMeta.get(id);
      if (meta && meta.parentAgentId === parentAgentId) {
        const ch = this.characters.get(id);
        if (ch) {
          if (ch.matrixEffect === 'despawn') {
            // Already despawning — just clean up maps
            this.subagentMeta.delete(id);
            toRemove.push(key);
            continue;
          }
          if (ch.seatId) {
            const seat = this.seats.get(ch.seatId);
            if (seat) seat.assigned = false;
            ch.seatId = null;
          }
          // Start despawn animation
          startMatrixEffect(ch, 'despawn');
          ch.bubbleType = null;
        }
        this.subagentMeta.delete(id);
        this.forgetSelection(id);
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      this.subagentIdMap.delete(key);
    }
  }

  /** Look up the sub-agent character ID for a given parent+toolId, or null */
  getSubagentId(parentAgentId: number, parentToolId: string): number | null {
    return this.subagentIdMap.get(`${parentAgentId}:${parentToolId}`) ?? null;
  }

  setAgentActive(id: number, active: boolean): void {
    const ch = this.characters.get(id);
    if (ch) {
      const turnEnded = !active && ch.isActive;
      ch.isActive = active;
      // Only a turn that just ended stands the agent up: one already at rest
      // (restored, or told again on a reconnect) keeps resting.
      if (turnEnded) {
        // Sentinel -1: signals turn just ended, skip next seat rest timer.
        // Prevents the WALK handler from setting a 2-4 min rest on arrival.
        ch.seatTimer = -1;
        ch.path = [];
        ch.moveProgress = 0;
      }
      this.rebuildFurnitureInstances();
    }
  }

  /** Start an agent at rest: not working, and seated for a usual rest when it has a chair
   *  (then it gets up and wanders); without one it stands at once. */
  restAgent(id: number): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    ch.isActive = false;
    if (ch.seatId && ch.state === CharacterState.TYPE) restInChair(ch);
    else ch.seatTimer = 0;
    this.rebuildFurnitureInstances();
  }

  /** The declared state a piece is drawn in now (its state rules' pick, e.g. a PC's
   *  "on"), or null when it shows its usual sprite. */
  pieceShownState(uid: string): string | null {
    return this.shownStates.get(uid) ?? null;
  }

  /** Rebuild furniture instances, each piece in the state its rules say (a piece
   *  with no art for that state keeps its usual sprite), animated states on the
   *  current frame. */
  private rebuildFurnitureInstances(shown = this.pieces.showingStates()): void {
    this.shownStates = shown;
    const placed = this.shownLayout().furniture;
    if (shown.size === 0) {
      this.furniture = layoutToFurnitureInstances(placed);
      return;
    }

    const animFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    const modifiedFurniture: PlacedFurniture[] = placed.map((item) => {
      const state = shown.get(item.uid);
      if (!state) return item;
      let type = getStateVariant(item.type, state);
      if (!type || type === item.type) return item;
      const frames = getAnimationFrames(type);
      if (frames && frames.length > 1) type = frames[animFrame % frames.length];
      return { ...item, type };
    });

    this.furniture = layoutToFurnitureInstances(modifiedFurniture);
  }

  setAgentTool(id: number, tool: string | null): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.currentTool = tool;
    }
  }

  showPermissionBubble(id: number): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.bubbleType = 'permission';
      ch.bubbleTimer = 0;
    }
  }

  clearPermissionBubble(id: number): void {
    const ch = this.characters.get(id);
    if (ch && ch.bubbleType === 'permission') {
      ch.bubbleType = null;
      ch.bubbleTimer = 0;
    }
  }

  showWaitingBubble(id: number, awaitingInput = false): void {
    const ch = this.characters.get(id);
    if (ch) {
      ch.bubbleType = 'waiting';
      ch.waitingAwaitingInput = awaitingInput;
      ch.bubbleTimer = WAITING_BUBBLE_DURATION_SEC;
    }
  }

  /** Dismiss bubble on click — permission: instant, waiting: quick fade */
  dismissBubble(id: number): void {
    const ch = this.characters.get(id);
    if (!ch || !ch.bubbleType) return;
    if (ch.bubbleType === 'permission') {
      ch.bubbleType = null;
      ch.bubbleTimer = 0;
    } else if (ch.bubbleType === 'waiting') {
      // Trigger immediate fade (0.3s remaining)
      ch.bubbleTimer = Math.min(ch.bubbleTimer, DISMISS_BUBBLE_FAST_FADE_SEC);
    }
  }

  // ── Pets ──────────────────────────────────────────────────────

  /**
   * Add a pet to the live runtime. Spawns at a uniformly-random walkable tile.
   * Mirror in `this.layout.pets` so debounced saveLayout serialises the roster.
   * Bounds-checks petType against the loaded sprite count to defend against stale layouts.
   */
  addPet(placedPet: PlacedPet): void {
    // Defensive guards (upstream 5e6c0a0)
    if (
      typeof placedPet.id !== 'string' ||
      placedPet.id.length === 0 ||
      placedPet.id.length > MAX_PET_ID_LENGTH
    ) {
      return;
    }
    if (
      !Number.isInteger(placedPet.petType) ||
      placedPet.petType < 0 ||
      placedPet.petType >= getPetCount()
    ) {
      return;
    }
    if (this.pets.some((p) => p.id === placedPet.id)) return; // de-dupe
    if (this.walkableTiles.length === 0) return; // no spawn space — silently drop

    const spawn = this.walkableTiles[Math.floor(Math.random() * this.walkableTiles.length)];
    const pet = createPet(placedPet.id, placedPet.petType, spawn.col, spawn.row);
    pet.name = getPetName(placedPet.petType);
    this.pets.push(pet);
    this.syncLayoutPets();
  }

  /** Remove a pet by id. Idempotent. */
  removePet(id: string): void {
    const before = this.pets.length;
    this.pets = this.pets.filter((p) => p.id !== id);
    if (this.pets.length !== before) {
      this.syncLayoutPets();
    }
  }

  /** Shallow snapshot for external consumers (renderer, hooks). */
  getPets(): Pet[] {
    return this.pets.slice();
  }

  /** Unique petType values currently placed. Used by the Pets toolbar to mark active rows. */
  getActivePetTypes(): number[] {
    const seen = new Set<number>();
    for (const p of this.pets) seen.add(p.petType);
    return Array.from(seen);
  }

  /**
   * Hit-test pets at a pixel world position. Sorts back-to-front (largest y wins on tie)
   * so the visually-frontmost pet receives the click.
   * Returns the pet id or null.
   */
  getPetAt(worldX: number, worldY: number): string | null {
    const ordered = this.pets.slice().sort((a, b) => b.y - a.y);
    for (const pet of ordered) {
      const left = pet.x - PET_HIT_HALF_WIDTH;
      const right = pet.x + PET_HIT_HALF_WIDTH;
      const top = pet.y - PET_HIT_HEIGHT;
      const bottom = pet.y;
      if (worldX >= left && worldX <= right && worldY >= top && worldY <= bottom) {
        return pet.id;
      }
    }
    return null;
  }

  /** Show the heart bubble on a pet for WAITING_BUBBLE_DURATION_SEC. */
  showPetBubble(petId: string): void {
    const pet = this.pets.find((p) => p.id === petId);
    if (!pet) return;
    pet.bubbleType = 'heart';
    pet.bubbleTimer = WAITING_BUBBLE_DURATION_SEC;
  }

  /** Dismiss the heart bubble on click; collapses timer to a fast fade. */
  dismissPetBubble(petId: string): void {
    const pet = this.pets.find((p) => p.id === petId);
    if (!pet || !pet.bubbleType) return;
    pet.bubbleTimer = Math.min(pet.bubbleTimer, DISMISS_BUBBLE_FAST_FADE_SEC);
  }

  /**
   * Reconcile `this.pets` to match the layout's placed-pet roster.
   * - Pets in layout but not in runtime → spawn via addPet().
   * - Pets in runtime but not in layout → remove.
   * - Pets in both → keep existing runtime state (position, FSM).
   *
   * Called from constructor and rebuildFromLayout. Always runs AFTER walkableTiles
   * is populated.
   */
  private rebuildPetsFromLayout(layout: OfficeLayout): void {
    const placed = layout.pets ?? [];
    const placedIds = new Set(placed.map((p) => p.id));

    // 1. Remove pets no longer in layout
    this.pets = this.pets.filter((p) => placedIds.has(p.id));

    // 2. Add pets that exist in layout but not in runtime
    const existingIds = new Set(this.pets.map((p) => p.id));
    for (const p of placed) {
      if (existingIds.has(p.id)) continue;
      this.addPet(p); // pushes onto this.pets, calls syncLayoutPets()
    }
    // syncLayoutPets() inside addPet keeps this.layout.pets coherent; one final
    // sync handles the removal-only branch where addPet was never called.
    this.syncLayoutPets();
  }

  /**
   * Re-export the current pet roster into `this.layout.pets`. Called only from
   * mutating methods (addPet / removePet / rebuildPetsFromLayout) — NEVER from
   * getLayout(), which runs on every render frame.
   */
  private syncLayoutPets(): void {
    this.layout.pets = this.pets.map((p) => ({ id: p.id, petType: p.petType }));
  }

  setTeamInfo(
    id: number,
    teamName?: string,
    agentName?: string,
    isTeamLead?: boolean,
    leadAgentId?: number,
    teamUsesTmux?: boolean,
  ): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    const wasUnlinked = ch.leadAgentId === undefined;
    ch.teamName = teamName;
    ch.agentName = agentName;
    ch.isTeamLead = isTeamLead;
    ch.leadAgentId = leadAgentId;
    if (teamUsesTmux !== undefined) {
      ch.teamUsesTmux = teamUsesTmux;
    }
    // A teammate is not a headless agent: clicking it focuses its lead's terminal.
    // Adopted sessions are marked headless at creation and only later discovered
    // to be teammates, so drop the mark once the link lands.
    if (leadAgentId !== undefined) {
      ch.isHeadless = false;
    }
    // A teammate discovered only after its plain external session was adopted is
    // linked here, not at creation, so it never went through the seat-next-to-lead
    // path addAgent runs for inline teammates. Cluster it now, once, on first link.
    if (wasUnlinked && leadAgentId !== undefined && !isTeamLead) {
      this.reseatNextToLead(id, leadAgentId);
    }
  }

  /** Mark an agent as headless (adopted, no terminal to focus). */
  setHeadless(id: number, headless: boolean): void {
    const ch = this.characters.get(id);
    if (!ch) return;
    ch.isHeadless = headless;
  }

  setAgentContext(id: number, contextTokens: number, maxContextTokens: number): void {
    const ch = this.characters.get(id);
    if (!ch || contextUsedShare(contextTokens, maxContextTokens) === null) return;
    ch.contextTokens = contextTokens;
    ch.maxContextTokens = maxContextTokens;
    ch.contextReported = true;
  }

  update(dt: number): void {
    if (this.buildout.advance(dt)) this.rebuildFurnitureInstances();

    // Furniture animation cycling
    const prevFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    this.furnitureAnimTimer += dt;
    const newFrame = Math.floor(this.furnitureAnimTimer / FURNITURE_ANIM_INTERVAL_SEC);
    if (newFrame !== prevFrame) {
      this.rebuildFurnitureInstances();
    }

    // The greeter materializes and dematerializes like anyone else, but runs
    // no FSM — it stands where it spawned for as long as the ask is up.
    if (this.greeter) tickBlink(this.greeter, dt, false);
    this.handoff.update(dt);
    if (this.greeter && advanceMatrixEffect(this.greeter, dt) === 'despawned') {
      this.greeter = null;
    }

    const toDelete: number[] = [];
    for (const ch of this.characters.values()) {
      tickBlink(ch, dt, ch.state === CharacterState.TYPE);
      const effect = advanceMatrixEffect(ch, dt);
      if (effect !== 'none') {
        if (effect === 'despawned') toDelete.push(ch.id);
        continue; // skip normal FSM while the effect is (or just was) active
      }

      if (ch.isSubagent && ch.seatId) {
        updateSeatedHelper(ch, dt);
      } else if (ch.isSubagent) {
        const lead = ch.parentAgentId !== null ? this.characters.get(ch.parentAgentId) : undefined;
        // Helpers gather around the lead's seat, not the lead: an idle lead
        // wanders, and its helpers should not trail it around the office.
        const home = anchorTile(lead, this.seats) ?? null;
        updateHelper(
          ch,
          dt,
          home,
          this.helperFacing(lead),
          () => (home ? this.helperSpot(ch, home) : null),
          this.tileMap,
          this.blockedTiles,
        );
      } else if (!this.visits.step(ch, dt)) {
        // On no errand: the usual FSM. Temporarily unblock own seat so
        // character can pathfind to it
        this.withOwnSeatUnblocked(ch, () =>
          updateCharacter(ch, dt, this.walkableTiles, this.seats, this.tileMap, this.blockedTiles),
        );
      }

      if (ch.saying) {
        ch.saying.left -= dt;
        if (ch.saying.left <= 0) ch.saying = null;
      }

      // Tick bubble timer for waiting bubbles
      if (ch.bubbleType === 'waiting') {
        ch.bubbleTimer -= dt;
        if (ch.bubbleTimer <= 0) {
          ch.bubbleType = null;
          ch.bubbleTimer = 0;
        }
      }
    }
    // Remove characters that finished despawn
    for (const id of toDelete) {
      this.characters.delete(id);
    }

    // A piece's state follows its facts as they change: a PC turns on when its agent
    // sits down to work, not when the turn starts.
    const shown = this.pieces.showingStates();
    if (!sameMap(shown, this.shownStates)) this.rebuildFurnitureInstances(shown);

    // ── Pet FSM ────────────────────────────────────────────────
    for (const pet of this.pets) {
      updatePet(pet, dt, this.walkableTiles, this.characters, this.tileMap, this.blockedTiles);

      // Tick heart bubble timer (mirrors character waiting-bubble pattern)
      if (pet.bubbleType) {
        pet.bubbleTimer -= dt;
        if (pet.bubbleTimer <= 0) {
          pet.bubbleType = null;
          pet.bubbleTimer = 0;
        }
      }
    }
  }

  /** The `saveAgentSeats` payload: palette, hue and seat for every agent worth
   *  restoring. Sub-agents are excluded because they are derived state the
   *  runtime re-materializes, and the greeter never reaches here at all —
   *  it is not in `characters`. */
  getPersistableSeats(): Record<
    number,
    { palette: number; repeat: number; seatId: string | null }
  > {
    const seats: Record<number, { palette: number; repeat: number; seatId: string | null }> = {};
    for (const ch of this.characters.values()) {
      if (ch.isSubagent) continue;
      seats[ch.id] = { palette: ch.palette, repeat: ch.repeat, seatId: ch.seatId };
    }
    return seats;
  }

  /** Everything the renderer draws: the agents plus, while the first-run ask
   *  is up, the consent greeter. This is the ONE place the greeter joins the
   *  agents — every other consumer reads `characters` and gets agents only. */
  getCharacters(): Character[] {
    const chars = Array.from(this.characters.values());
    if (this.greeter) chars.push(this.greeter);
    return chars;
  }

  /** Get character at pixel position (for hit testing). Returns id or null.
   *  Agents only: clicks pass straight through the consent greeter, which is
   *  a prop, not something to select or follow. */
  getCharacterAt(worldX: number, worldY: number): number | null {
    const chars = Array.from(this.characters.values()).sort((a, b) => b.y - a.y);
    for (const ch of chars) {
      if (characterHit(ch, worldX, worldY)) return ch.id;
    }
    return null;
  }

  /** Is the Intro's greeter under this point? (It is no agent: hovered, never clicked.) */
  greeterAt(worldX: number, worldY: number): boolean {
    return this.greeter !== null && characterHit(this.greeter, worldX, worldY);
  }
}

/** A character's hit box: its 16×24 sprite, anchored bottom-centre, lower while it
 *  sits; none while it dematerializes. */
function characterHit(ch: Character, worldX: number, worldY: number): boolean {
  if (ch.matrixEffect === 'despawn' || ch.spawnHeld) return false;
  const sittingOffset = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
  const anchorY = ch.y + sittingOffset;
  return (
    worldX >= ch.x - CHARACTER_HIT_HALF_WIDTH &&
    worldX <= ch.x + CHARACTER_HIT_HALF_WIDTH &&
    worldY >= anchorY - CHARACTER_HIT_HEIGHT &&
    worldY <= anchorY
  );
}
