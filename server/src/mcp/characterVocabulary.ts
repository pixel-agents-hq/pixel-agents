/**
 * The words the Pixel Office MCP addresses characters and their colours in,
 * shared by the listings (charactersView.ts) and the edits (characterEditOps.ts,
 * directoryOps.ts, launches): the ONE character resolver (by id, exact name or
 * palette index; an ambiguous name is refused with the matching ids), the colour
 * naming (`namedColors`, `describeColor`) a Character edit resolves colours
 * against, and the slots a character wears parts in.
 */

import {
  CHARACTER_SLOTS,
  type CharacterColor,
  characterIdOf,
  type CharacterProfile,
} from '../../../core/src/characterProfiles.js';
import { SWATCHES } from '../../../core/src/characters/art/artColors.js';
import { colorKey, isAsDrawn } from '../../../core/src/characters/color.js';
import type { CharacterRenderer } from '../../../core/src/characters/renderer.js';
import {
  colorArt,
  type ColorKey,
  layerOf,
  LAYERS,
  type SlotKey,
  TABS,
} from '../../../core/src/characters/slots.js';
import type { Underwear } from '../../../core/src/characters/wardrobe.js';
import { getCharacterProfiles } from '../characterProfilesStore.js';
import { CHARACTER_ROSTER_HINT_MAX } from '../constants.js';
import { getPaletteCount } from '../paletteAssigner.js';

// ── Addressing ──────────────────────────────────────────────

/** How an agent names a character: its id, its exact name, or its palette index. */
export type CharacterRef = string | number;

/** A character found (its palette index and profile), or why not. */
export type CharacterLookup =
  { ok: true; index: number; profile: CharacterProfile } | { ok: false; reason: string };

/** The roster spelled out for a refusal, or a pointer to list_characters when it is long. */
function rosterHint(profiles: readonly CharacterProfile[]): string {
  if (profiles.length > CHARACTER_ROSTER_HINT_MAX) {
    return `list_characters lists the ${profiles.length} characters.`;
  }
  const each = profiles.map((p, i) => `${i} ${p.name || '(unnamed)'} (${characterIdOf(p, i)})`);
  return `the roster is ${each.join(', ')}.`;
}

/**
 * The character `ref` names in `profiles`: a palette index, else an id, else a name —
 * exactly, else ignoring case. A name several characters share is refused with their
 * ids (an id always names one).
 */
export function findCharacter(
  profiles: readonly CharacterProfile[],
  ref: CharacterRef,
): CharacterLookup {
  if (typeof ref === 'number') {
    if (Number.isInteger(ref) && ref >= 0 && ref < profiles.length) {
      return { ok: true, index: ref, profile: profiles[ref] };
    }
    return { ok: false, reason: `There is no character ${ref}: ${rosterHint(profiles)}` };
  }
  const wanted = ref.trim();
  const found = (index: number): CharacterLookup => ({
    ok: true,
    index,
    profile: profiles[index],
  });
  const byId = profiles.findIndex((p, i) => characterIdOf(p, i) === wanted);
  if (byId >= 0) return found(byId);
  const named = (same: (name: string) => boolean): number[] =>
    profiles.flatMap((p, i) => (p.name !== undefined && same(p.name) ? [i] : []));
  let matches = named((name) => name === wanted);
  if (matches.length === 0) {
    matches = named((name) => name.toLowerCase() === wanted.toLowerCase());
  }
  if (matches.length === 1) return found(matches[0]);
  if (matches.length > 1) {
    const ids = matches.map((i) => `${characterIdOf(profiles[i], i)} (palette ${i})`);
    return {
      ok: false,
      reason: `${matches.length} characters are called ${wanted}: ${ids.join(', ')}. Name one by its id.`,
    };
  }
  return {
    ok: false,
    reason: `There is no character called ${wanted}: ${rosterHint(profiles)}`,
  };
}

/**
 * The palette a launch's `character` names: a roster character (findCharacter), or a
 * palette index past the roster that an external character sprite (char_N.png) holds.
 */
export function paletteOf(
  ref: CharacterRef,
): { ok: true; palette: number } | { ok: false; reason: string } {
  const profiles = getCharacterProfiles();
  if (
    typeof ref === 'number' &&
    Number.isInteger(ref) &&
    ref >= profiles.length &&
    ref < getPaletteCount()
  ) {
    return { ok: true, palette: ref };
  }
  const found = findCharacter(profiles, ref);
  return found.ok ? { ok: true, palette: found.index } : found;
}

// ── Colours ─────────────────────────────────────────────────

/** Every colour key, in draw order, with the piece that owns it (the first to take it). */
export const COLOR_PIECES: ReadonlyArray<{ key: ColorKey; pix: string }> = LAYERS.flatMap((l, i) =>
  l.color && LAYERS.findIndex((o) => o.color === l.color) === i
    ? [{ key: l.color, pix: l.pix }]
    : [],
);

/** A colour key's name: its Characters-view picker's, else its piece's. */
export function colorLabel(key: ColorKey, pix: string): string {
  for (const tab of TABS) {
    const picker = tab.pickers.find((p) => p.key === key);
    if (picker && picker.label !== 'Colour') return picker.label;
  }
  return layerOf(pix).label;
}

/** The swatches a colour key without a category palette offers (eyes, lashes, underwear, tie). */
export const swatchesOf = (key: ColorKey): readonly string[] =>
  key === 'eyes' || key === 'lashes' ? SWATCHES[key] : SWATCHES.default;

/** The name of the art's own colours, for every key. */
export const AS_DRAWN = 'As drawn';

/**
 * The named colours a colour key offers, as the Characters view shows them: its
 * category's palette squares (each part has its own value per square), or — for keys
 * without one — hex swatches fitted to the part's shading. Every key also takes
 * "As drawn" (the art's own colours).
 */
export function namedColors(
  renderer: CharacterRenderer,
  key: ColorKey,
): { named: Array<{ name: string; hex: string }> } | { swatches: readonly string[] } {
  const pix = COLOR_PIECES.find((c) => c.key === key)?.pix ?? key;
  const palette = renderer.wardrobe.manifest.palettes[pix];
  if (palette) return { named: palette.squares.map((sq) => ({ name: sq.label, hex: sq.hex })) };
  return { swatches: swatchesOf(key) };
}

/** A stored colour in words: the palette square, swatch or colourway it is, and its hex. */
export interface DescribedColor {
  /** Exactly as stored: passing it back as {h, s, b, c} (and palette) reproduces it. */
  value: CharacterColor;
  /** The named colour it is: a palette square's name, or "As drawn". */
  name?: string;
  /** The part colourway it starts from. */
  colorway?: string;
  /** Its main tone on the part worn (null when nothing worn takes it). */
  hex: string | null;
  /** True when `hex` is only the tone it shows (not a swatch it was picked as). */
  approximate?: boolean;
}

/** How colour key `key` of profile `p` reads: name, colourway or swatch hex, plus its tone. */
export function describeColor(
  renderer: CharacterRenderer,
  p: CharacterProfile,
  key: ColorKey,
  value: CharacterColor,
): DescribedColor {
  const art = colorArt(p, key);
  const out: DescribedColor = { value, hex: null };
  if (value.palette) out.colorway = value.palette;
  const same = colorKey(value);
  const palette = renderer.paletteFor(art);
  if (palette) {
    const i = palette.row.findIndex((cv) => colorKey(cv) === same);
    if (i >= 0) out.name = palette.squares[i].label;
  } else if (art) {
    const swatch = swatchesOf(key).find(
      (hex) => colorKey(renderer.swatchValue(art, hex, key)) === same,
    );
    if (swatch) out.hex = swatch;
  }
  if (!out.name && isAsDrawn(value)) out.name = AS_DRAWN;
  if (out.hex === null && art) {
    out.hex = renderer.wayHex(art, value);
    if (out.hex) out.approximate = true;
  }
  return out;
}

/** The colourways the part art at `artPath` comes in. */
export const colorwaysOf = (renderer: CharacterRenderer, artPath: string): string[] =>
  Object.keys(renderer.wardrobe.swaps.get(artPath) ?? {});

// ── Slots ───────────────────────────────────────────────────

/** Slots a character wears parts in, besides its body. */
export const PART_SLOTS = CHARACTER_SLOTS.filter((slot) => slot !== 'body');

const UNDERWEAR_SLOTS: readonly Underwear[] = ['utop', 'under'];
export const isUnderwear = (slot: SlotKey): slot is Underwear =>
  (UNDERWEAR_SLOTS as readonly string[]).includes(slot);
