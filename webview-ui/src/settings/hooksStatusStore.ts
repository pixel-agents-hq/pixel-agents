/**
 * Each provider's hooks status as the server last reported it (hooksStatus),
 * outside React like usage/usageStore.ts: the Intro's verdict (useIntroTour),
 * the Settings switch (ProviderPage) and App's Intro start boxes all read it.
 *
 * `installed` is the ACTUAL install state, not the hooksEnabled preference:
 * that defaults to true while first-run consent is pending, so a switch bound
 * to it would read "on" over an empty ~/.claude/settings.json. `seq` counts
 * hooksStatus ARRIVALS per provider: a failed install re-reports the `false`
 * already held, so only an arrival says the server answered — and A's status
 * is never a verdict on B's install.
 */

import { useSyncExternalStore } from 'react';

export interface HooksStatusState {
  /** Install state per provider; absent until its first hooksStatus. */
  installed: Record<string, boolean>;
  /** hooksStatus arrivals per provider. */
  seq: Record<string, number>;
  /** Per provider, the consent copy its hooksStatus carries (the provider's
   *  own, the terms the Intro's ask shows): what the Settings switch offers
   *  behind its Read more. Absent until a status carrying it arrived. */
  terms: Record<string, { headline: string; disclosure: string }>;
}

const EMPTY: HooksStatusState = { installed: {}, seq: {}, terms: {} };
let state: HooksStatusState = EMPTY;
const listeners = new Set<() => void>();

/**
 * Take a hooksStatus (useExtensionMessages, whose branch still moots the
 * consent queue). It needs a string providerId and a boolean installed;
 * returns what it took, or null when it took nothing.
 */
export function handleHooksStatusMessage(msg: {
  [key: string]: unknown;
}): { providerId: string; installed: boolean } | null {
  if (typeof msg.installed !== 'boolean' || typeof msg.providerId !== 'string') return null;
  const providerId = msg.providerId;
  const installed = msg.installed;
  const { headline, disclosure } = msg;
  update({
    installed: { ...state.installed, [providerId]: installed },
    seq: { ...state.seq, [providerId]: (state.seq[providerId] ?? 0) + 1 },
    terms:
      typeof headline === 'string' && typeof disclosure === 'string'
        ? { ...state.terms, [providerId]: { headline, disclosure } }
        : state.terms,
  });
  return { providerId, installed };
}

/** Whether a provider's status has arrived: until then nothing may ask to
 *  change its hooks (ProviderPage). */
export function hooksReported(providerId: string): boolean {
  return Object.hasOwn(state.installed, providerId);
}

export function hooksStatusState(): HooksStatusState {
  return state;
}

export function subscribeHooksStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHooksStatus(): HooksStatusState {
  return useSyncExternalStore(subscribeHooksStatus, hooksStatusState);
}

function update(next: HooksStatusState): void {
  state = next;
  for (const l of listeners) l();
}

/** Tests only: forget everything. */
export function resetHooksStatusStoreForTests(): void {
  state = EMPTY;
}
