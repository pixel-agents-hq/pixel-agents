/**
 * The external assets the user added, as the server last listed them
 * (`externalAssetsLoaded`, privileged offices only), outside React like
 * settingsStore.ts: read by Settings → External assets (useExternalAssets).
 */

import { useSyncExternalStore } from 'react';

import type { ExternalAsset } from '../../../core/src/messages.js';

const NONE: ExternalAsset[] = [];
let assets: ExternalAsset[] = NONE;
const listeners = new Set<() => void>();

/** Take an `externalAssetsLoaded` (useExtensionMessages). Returns whether it
 *  was one, accepted or not (a list that is not an array is ignored). */
export function handleExternalAssetsMessage(msg: {
  type?: unknown;
  [key: string]: unknown;
}): boolean {
  if (msg.type !== 'externalAssetsLoaded') return false;
  if (Array.isArray(msg.assets)) {
    assets = msg.assets as ExternalAsset[];
    for (const l of listeners) l();
  }
  return true;
}

/** The list as held; the same array until a message replaces it. */
export function externalAssets(): ExternalAsset[] {
  return assets;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The external assets, re-rendering on every new list. */
export function useExternalAssets(): ExternalAsset[] {
  return useSyncExternalStore(subscribe, externalAssets);
}

/** Tests only: forget the list. */
export function resetExternalAssetsStoreForTests(): void {
  assets = NONE;
}
