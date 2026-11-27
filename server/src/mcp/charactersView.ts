/**
 * The roster and the wardrobe as the Pixel Office MCP describes them
 * (list_wardrobe, list_characters): what characters are made of, each
 * character's parts and colours in words an agent can copy, the Directories
 * that use it and the agents wearing it, and a picture of it drawn here by the
 * server (characterArt.ts: core's renderer, no office needed).
 *
 * Its words — the character resolver and the colour naming — are
 * characterVocabulary.ts's, which the edits use too: what list_wardrobe offers
 * is what an edit accepts.
 */

import {
  characterIdOf,
  type CharacterProfile,
  DEFAULT_EYE_ROWS,
  EYE_ROWS,
  MAX_CHARACTER_PROFILES,
} from '../../../core/src/characterProfiles.js';
import type { CharacterRenderer } from '../../../core/src/characters/renderer.js';
import {
  ACCESSORIES,
  type ColorKey,
  EXCLUSIVE_SLOTS,
  EYE_SHAPES,
  eyeShape,
  layerOf,
  type SlotKey,
  UNDERWEAR,
} from '../../../core/src/characters/slots.js';
import { partArt } from '../../../core/src/characters/wardrobe.js';
import { characterPreviewPng, characterRenderer } from '../characterArt.js';
import { getCharacterProfiles, getWardrobeItems } from '../characterProfilesStore.js';
import { CHARACTER_PREVIEW_LIMIT } from '../constants.js';
import { getPaletteCount } from '../paletteAssigner.js';
import type { CharacterEdits } from './characterEdits.js';
import {
  COLOR_PIECES,
  colorLabel,
  colorwaysOf,
  describeColor,
  type DescribedColor,
  findCharacter,
  isUnderwear,
  namedColors,
  PART_SLOTS,
} from './characterVocabulary.js';
import type { OfficeFacts } from './officeFacts.js';
import type { CharacterOps } from './officeOperations.js';

// ── The wardrobe (list_wardrobe) ────────────────────────────

/** A slot's name: its accessory card's, else its piece's. */
const slotLabel = (slot: SlotKey): string =>
  ACCESSORIES.find((a) => a.key === slot)?.label ?? layerOf(slot).label;

const COLOR_FORMATS = {
  name: '{"name": "Yellow"}: a named colour of that colour key (colors[].named), or "As drawn" (the art\'s own colours).',
  colorway:
    '{"colorway": "Navy"}: one of the worn part\'s exact colourways (slots[].parts[].colorways).',
  hex: '{"hex": "#rrggbb"}: any colour, fitted to the part\'s shading as the swatches are (colors[].swatches are hexes too).',
  hsbc: '{"h", "s", "b", "c"} (optionally "colorize": true): exact slider values, as list_characters shows them under `value`.',
  none: "null: unset (the art's own colours, or the default the rules name).",
};

/** The wardrobe in an agent's terms (list_wardrobe): parts, colours, eyes, bodies, rules. */
export function wardrobeListing(renderer: CharacterRenderer): Record<string, unknown> {
  const { wardrobe } = renderer;
  const parts = wardrobe.manifest.parts;
  const slots = PART_SLOTS.filter((slot) => !isUnderwear(slot)).map((slot) => ({
    slot,
    label: slotLabel(slot),
    parts: (parts[slot] ?? []).map((part) => {
      const colorways = colorwaysOf(renderer, partArt(slot, part.id));
      return {
        id: part.id,
        label: part.label,
        ...(part.base ? { custom: true, base: part.base } : {}),
        ...(colorways.length ? { colorways } : {}),
        ...(slot === 'full' && wardrobe.art.has(partArt('tie', part.id)) ? { has_tie: true } : {}),
      };
    }),
  }));
  // Keys sharing one palette (the clothes) list it once, at the first of them.
  const listed = new Map<string, ColorKey>();
  const colors = COLOR_PIECES.map(({ key, pix }) => {
    const offered = namedColors(renderer, key);
    const content = JSON.stringify(offered);
    const first = listed.get(content);
    if (!first) listed.set(content, key);
    return { key, label: colorLabel(key, pix), ...(first ? { same_as: first } : offered) };
  });
  return {
    sprite:
      'A character is 16x32 pixels a frame: a part is a few pixels, so looks come from shapes and colours, not detail.',
    slots,
    bodies: (parts.body ?? []).map((body) => ({
      id: body.id,
      label: body.label,
      default_eye_shape: eyeShape({ body: body.id }).id,
    })),
    underwear: {
      slots: { utop: slotLabel('utop'), under: slotLabel('under') },
      part: UNDERWEAR,
      note: 'Each is "basic" or none. It shows only where nothing covers it: the under top without a top or outfit, the under bottom without pants or an outfit.',
    },
    eye_shapes: EYE_SHAPES.map((shape) => ({
      id: shape.id,
      label: shape.label,
      description: shape.title,
    })),
    eye_rows: {
      values: EYE_ROWS,
      default: DEFAULT_EYE_ROWS,
      note: 'Which pixel of each eye takes the eye colour (the other stays black pupil).',
    },
    colors,
    color_formats: COLOR_FORMATS,
    rules: {
      exclusive_slots: EXCLUSIVE_SLOTS,
      roster_limit: MAX_CHARACTER_PROFILES,
      notes: [
        'A colour applies to the part worn in its slot; skin colours the body.',
        'The tie colour shows only on an outfit with has_tie; uncoloured, it wears the outfit colour.',
        'An uncoloured beard wears the hair colour.',
        'Gray clothes nobody coloured are worn white, gray hair dark brown.',
        'Named colours give each part its own value: the same name looks alike on every part.',
      ],
    },
  };
}

// ── The roster (list_characters) ────────────────────────────

/** One roster character, as list_characters describes it. */
export interface OfficeCharacter {
  id: string;
  name: string | null;
  palette: number;
  body: string;
  eyeShape: string;
  eyeRows: string;
  /** Slot → the part worn (absent slots wear nothing). */
  parts: Record<string, { id: string; label: string }>;
  /** Colour key → its colour, for the colours set (the rest are the art's own or a default). */
  colors: Record<string, DescribedColor>;
  /** Pieces carrying pixel edits ('<piece>:<part>'): the picture shows them, parts and colours don't. */
  editedPieces: string[];
  /** The Directories using it as a default character, in their order. */
  directories: string[];
  /** The agents wearing it now. */
  agents: number[];
}

function describeCharacter(
  renderer: CharacterRenderer,
  p: CharacterProfile,
  index: number,
  directories: ReadonlyArray<{ name: string; characters: readonly number[] }>,
  wearers: number[],
): OfficeCharacter {
  const parts: OfficeCharacter['parts'] = {};
  for (const slot of PART_SLOTS) {
    const id = p[slot];
    if (!id) continue;
    const label = isUnderwear(slot)
      ? 'Underwear'
      : (renderer.wardrobe.manifest.parts[slot]?.find((part) => part.id === id)?.label ??
        `${id} (not in the wardrobe)`);
    parts[slot] = { id, label };
  }
  const colors: OfficeCharacter['colors'] = {};
  for (const { key } of COLOR_PIECES) {
    const value = p.colors?.[key];
    if (value) colors[key] = describeColor(renderer, p, key, value);
  }
  return {
    id: characterIdOf(p, index),
    name: p.name || null,
    palette: index,
    body: p.body,
    eyeShape: eyeShape(p).id,
    eyeRows: p.eyeRows ?? DEFAULT_EYE_ROWS,
    parts,
    colors,
    editedPieces: Object.keys(p.edits ?? {}),
    directories: directories.filter((d) => d.characters?.includes(index)).map((d) => d.name),
    agents: wearers,
  };
}

/** A character's picture, labelled. */
export interface CharacterPreview {
  id: string;
  name: string | null;
  palette: number;
  png: Buffer;
}

/** The characters capability: the wardrobe, the roster and its pictures, and agents'
 *  Character edits (committed by `edits`, characterEdits.ts). */
export function createCharacterOps(
  facts: Pick<OfficeFacts, 'store'>,
  /** The user's own Directories (config.json), with their default characters (palette indices). */
  userDirectories: () => ReadonlyArray<{
    name: string;
    path: string;
    characters: readonly number[];
  }>,
  edits: Pick<CharacterEdits, 'edit' | 'undo'>,
): CharacterOps {
  const renderer = () => characterRenderer(getWardrobeItems());
  return {
    listWardrobe: () => wardrobeListing(renderer()),

    listCharacters() {
      const r = renderer();
      const directories = userDirectories();
      const wearers = new Map<number, number[]>();
      for (const [id, agent] of facts.store) {
        if (agent.palette === undefined) continue;
        wearers.set(agent.palette, [...(wearers.get(agent.palette) ?? []), id]);
      }
      const profiles = getCharacterProfiles();
      return {
        characters: profiles.map((p, i) =>
          describeCharacter(r, p, i, directories, wearers.get(i) ?? []),
        ),
        externalSprites: Math.max(0, getPaletteCount() - profiles.length),
      };
    },

    characterAt(ref) {
      const found = findCharacter(getCharacterProfiles(), ref);
      return found.ok
        ? {
            id: characterIdOf(found.profile, found.index),
            name: found.profile.name ?? '',
            palette: found.index,
          }
        : { palette: ref };
    },

    previews(refs) {
      const profiles = getCharacterProfiles();
      const indices: number[] = [];
      for (const ref of refs) {
        const found = findCharacter(profiles, ref);
        if (!found.ok) return found;
        if (!indices.includes(found.index)) indices.push(found.index);
      }
      const items = getWardrobeItems();
      return {
        ok: true,
        previews: indices.slice(0, CHARACTER_PREVIEW_LIMIT).map((index) => ({
          id: characterIdOf(profiles[index], index),
          name: profiles[index].name || null,
          palette: index,
          png: characterPreviewPng(profiles[index], { items }),
        })),
        asked: indices.length,
      };
    },

    editCharacters: (agentId, ops) => edits.edit(agentId, ops),

    undoCharacterEdit: () => edits.undo(),
  };
}
