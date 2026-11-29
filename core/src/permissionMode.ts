/**
 * The Permission mode (glossary): how much the agents launched from the office
 * ask before they act. One per-host setting for every launch and resume; the
 * provider's declarations map it onto its CLI.
 */

import type { PermissionMode } from './messages.js';
import type { HookProvider } from './provider.js';

export type { PermissionMode };

/** A host that has chosen nothing launches in auto (run as ask by a
 *  provider that declares no auto mode: `effectivePermissionMode`). */
export const DEFAULT_PERMISSION_MODE: PermissionMode = 'auto';

const PERMISSION_MODES: readonly PermissionMode[] = ['ask', 'auto', 'skip'];

export function isPermissionMode(value: unknown): value is PermissionMode {
  return PERMISSION_MODES.includes(value as PermissionMode);
}

type ProviderModes = Pick<
  HookProvider,
  'askPermissionMode' | 'autoPermissionMode' | 'bypassPermissionMode'
>;

/** The modes a provider's launches can run in, in the order Settings offers
 *  them: ask always, auto only when it declares an auto mode, skip only when
 *  it declares a skip mode. */
export function offeredPermissionModes(provider: ProviderModes): PermissionMode[] {
  return PERMISSION_MODES.filter(
    (mode) =>
      mode === 'ask' ||
      (mode === 'auto' && provider.autoPermissionMode !== undefined) ||
      (mode === 'skip' && provider.bypassPermissionMode !== undefined),
  );
}

/** The office's Permission mode as this provider's launches run it: a mode
 *  it does not offer runs as ask. */
export function effectivePermissionMode(
  provider: ProviderModes,
  mode: PermissionMode,
): PermissionMode {
  return permissionModeAmong(offeredPermissionModes(provider), mode);
}

/** `mode` as launches run it among the `offered` modes: itself when offered,
 *  else ask (what Settings shows as chosen, from the offered list alone). */
export function permissionModeAmong(
  offered: readonly PermissionMode[],
  mode: PermissionMode,
): PermissionMode {
  return offered.includes(mode) ? mode : 'ask';
}

/** The least office Permission mode under which a launch may ask for the
 *  provider's own `mode` by name: the provider's ranking
 *  (`permissionModeNeeds`), skip for a mode it does not rank. */
export function officeModeNeededFor(
  provider: Pick<HookProvider, 'permissionModeNeeds'>,
  mode: string,
): PermissionMode {
  const needs = provider.permissionModeNeeds;
  const ranked = needs && Object.hasOwn(needs, mode) ? needs[mode] : undefined;
  return isPermissionMode(ranked) ? ranked : 'skip';
}

/** True when `mode` asks at least as much as `ceiling` (ask < auto < skip). */
export function isPermissionModeAtMost(mode: PermissionMode, ceiling: PermissionMode): boolean {
  return PERMISSION_MODES.indexOf(mode) <= PERMISSION_MODES.indexOf(ceiling);
}

/** What a launch in `mode` passes to the provider's `buildLaunchCommand`: ask
 *  is its ask mode by name (never left to the CLI's own start mode, which can
 *  be looser), auto its auto mode, skip its skip flag. A mode the provider
 *  does not offer launches as ask. */
export function launchPermissions(
  provider: ProviderModes,
  mode: PermissionMode,
): { bypassPermissions: boolean; permissionMode?: string } {
  const effective = effectivePermissionMode(provider, mode);
  if (effective === 'skip') return { bypassPermissions: true };
  if (effective === 'auto')
    return { bypassPermissions: false, permissionMode: provider.autoPermissionMode };
  return { bypassPermissions: false, permissionMode: provider.askPermissionMode };
}
