/**
 * The art messages, built in ONE place: the external characters, the pets and
 * the furniture as every office is sent them (the connect snapshot, the
 * re-broadcast after an external-assets change, VS Code's office open). The
 * load order they are sent in is their callers': characters, pets, then the
 * tiles, then furniture.
 */

import type {
  CharacterSpritesLoaded,
  FurnitureAssetsLoaded,
  PetSpritesLoaded,
} from '../../core/src/messages.js';
import type { LoadedAssets, LoadedCharacterSprites, LoadedPetSprites } from './assetLoader.js';

/** `characterSpritesLoaded`: the external characters (the cast's own are the profiles). */
export function characterSpritesMessage(sprites: LoadedCharacterSprites): CharacterSpritesLoaded {
  return { type: 'characterSpritesLoaded', characters: sprites.characters };
}

/**
 * `petSpritesLoaded`: parallel arrays, `pets[i]` (frame data) and
 * `petNames[i]` (display names from manifest.json). Manifest ids are dropped:
 * the webview indexes by `petType: number`.
 */
export function petSpritesMessage(pets: LoadedPetSprites): PetSpritesLoaded {
  return { type: 'petSpritesLoaded', pets: pets.pets, petNames: pets.manifests.map((m) => m.name) };
}

/** `furnitureAssetsLoaded`: the catalogue, and the sprites as a plain object (JSON has no Map). */
export function furnitureAssetsMessage(furniture: LoadedAssets): FurnitureAssetsLoaded {
  return {
    type: 'furnitureAssetsLoaded',
    catalog: furniture.catalog,
    sprites: Object.fromEntries(furniture.sprites),
  };
}
