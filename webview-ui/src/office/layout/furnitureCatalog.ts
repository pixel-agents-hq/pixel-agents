/**
 * The webview's furniture catalogue: core's catalogue (layout/catalog.ts) built
 * from the loaded assets, each entry carrying its sprite, held in module state
 * so the editor and renderer can look types up without passing it around.
 * activeCatalog() hands the same value to core's layout operations.
 */

import {
  activeCategories,
  animationFramesOf,
  catalogByCategory,
  catalogEntry,
  type CatalogItem,
  type CatalogSource,
  createFurnitureCatalog,
  emptyFurnitureCatalog,
  FURNITURE_CATEGORIES,
  type FurnitureCatalog,
  type FurnitureCategory,
  isRotatableType,
  orientationInGroup,
  rotatedType,
  stateVariantOf,
  toggledType,
} from '../../../../core/src/layout/catalog.js';
import type { SpriteData } from '../types.js';

export { FURNITURE_CATEGORIES, type FurnitureCategory };

export interface LoadedAssetData {
  catalog: Array<CatalogSource & { width: number; height: number }>;
  sprites: Record<string, SpriteData>;
}

/** @internal */
export interface CatalogEntryWithCategory extends CatalogItem {
  sprite: SpriteData;
}

let catalog: FurnitureCatalog<CatalogEntryWithCategory> =
  emptyFurnitureCatalog<CatalogEntryWithCategory>();
/** Bumped on every build, so anything drawn once from the catalogue's sprites knows to draw again. */
let catalogVersion = 0;
const catalogListeners = new Set<() => void>();

/** The catalogue built last (empty until assets load), for core's layout operations. */
export function activeCatalog(): FurnitureCatalog<CatalogEntryWithCategory> {
  return catalog;
}

/** A core operation with its catalogue argument dropped. Only for plain
 *  (non-overloaded, non-generic) operations: `infer` would mistype those. */
type Bound<F> = F extends (catalog: FurnitureCatalog, ...rest: infer A) => infer R
  ? (...rest: A) => R
  : never;

/** Bind a core operation to the catalogue the webview built last (read at each call). */
export function bindToCatalog<F extends (catalog: FurnitureCatalog, ...rest: never[]) => unknown>(
  op: F,
): Bound<F> {
  return ((...rest: never[]) => op(activeCatalog(), ...rest)) as Bound<F>;
}

/** Which catalogue is current: it changes on every successful build. */
export function getCatalogVersion(): number {
  return catalogVersion;
}

/** Hear of every catalogue built. Returns the unsubscribe. */
export function subscribeCatalog(listener: () => void): () => void {
  catalogListeners.add(listener);
  return () => catalogListeners.delete(listener);
}

/**
 * Build catalog from loaded assets. Returns true if successful.
 * Once built, all getCatalog* functions use the dynamic catalog.
 * Uses ONLY custom assets (excludes hardcoded furniture when assets are loaded).
 */
export function buildDynamicCatalog(assets: LoadedAssetData): boolean {
  if (!assets?.catalog || !assets?.sprites) return false;

  const built = createFurnitureCatalog<CatalogEntryWithCategory>(assets.catalog, (item, asset) => {
    const sprite = assets.sprites[asset.id];
    if (!sprite) {
      console.warn(`No sprite data for asset ${asset.id}`);
      return null;
    }
    return { ...item, sprite };
  });
  if (!built) return false;
  catalog = built;
  catalogVersion++;
  for (const listener of catalogListeners) listener();

  const rotGroupCount = new Set(Array.from(built.rotationGroups.values())).size;
  console.log(
    `✓ Built dynamic catalog with ${built.entries.size} assets (${built.visible.length} visible, ${rotGroupCount} rotation groups, ${built.stateGroups.size / 2} state pairs, ${built.animationGroups.size} animation groups)`,
  );
  return true;
}

export function getCatalogEntry(type: string): CatalogEntryWithCategory | undefined {
  return catalogEntry(catalog, type);
}

export function getCatalogByCategory(category: FurnitureCategory): CatalogEntryWithCategory[] {
  return catalogByCategory(catalog, category);
}

export const getActiveCategories = bindToCatalog(activeCategories);

// ── Rotation helpers ─────────────────────────────────────────────

/** Returns the next asset ID in the rotation group (cw or ccw), or null if not rotatable. */
export const getRotatedType = bindToCatalog(rotatedType);

/** Returns the toggled state variant (on↔off), or null if no state variant exists. */
export const getToggledType = bindToCatalog(toggledType);

/** The type's variant showing `state` (core's stateVariantOf), or null when it has no art for it. */
export const getStateVariant = bindToCatalog(stateVariantOf);

/** The type turned to face the viewer (its rotation group's `front`), or itself when it has none. */
export function getFrontType(type: string): string {
  return catalog.rotationGroups.get(type)?.members.front ?? type;
}

/** Returns true if the given furniture type is part of a rotation group. */
export const isRotatable = bindToCatalog(isRotatableType);

/** Get ordered animation frame asset IDs for a given type, or null if not animated. */
export const getAnimationFrames = bindToCatalog(animationFramesOf);

/**
 * Get the orientation of a type within its rotation group, or undefined if not in a group.
 * Used by the renderer to determine if a "left" orientation should be mirrored.
 */
export const getOrientationInGroup = bindToCatalog(orientationInGroup);
