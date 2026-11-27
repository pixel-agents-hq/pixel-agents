/**
 * What a launch asks for beyond where and as whom — the Pixel Office MCP's
 * launch_agent options (the drawer asks none of them) — and the ONE check of
 * them: a launch's own words (Nickname, model, first message) and its
 * permission mode against the provider's modes and the office's Permission
 * mode, which an asked mode may never be looser than (the MCP is not a way
 * around the setting).
 * Defined once, passed as one object from the tool to the launcher.
 */

import {
  effectivePermissionMode,
  isPermissionModeAtMost,
  launchPermissions,
  officeModeNeededFor,
  type PermissionMode,
} from '../../../core/src/permissionMode.js';
import type { HookProvider } from '../../../core/src/provider.js';
import { NICKNAME_MAX_LENGTH } from '../constants.js';

export interface LaunchAsks {
  /** The Nickname it is shown with, after its Directory. */
  nickname?: string;
  /** The session's first message: the CLI's starting prompt, on its command
   *  line (never typed into the terminal, so nothing races the TUI). */
  firstMessage?: string;
  /** The model the CLI runs (its own names and aliases). */
  model?: string;
  /** One of the provider's `permissionModes` (its own names), instead of the
   *  office's Permission mode: an agent's request, allowed only where the
   *  provider ranks it at or below that mode (`permissionModeNeeds`). */
  permissionMode?: string;
  /** The office's own Permission mode for this launch, in place of the
   *  setting: the server's choice, never an agent's (launch_agent cannot set
   *  it), so it is not held to the setting (the tutorial's Guide, in auto
   *  whatever the user chose). */
  officePermissionMode?: PermissionMode;
  /** A seat id: taken when free, else the office picks one. Wins over a
   *  resumed agent's old seat. */
  seatId?: string;
  /** Never skip permission prompts, whatever the office's Permission mode:
   *  with no mode asked, an office at skip launches this one as ask, and the
   *  provider's bypass mode is refused (the tutorial's Guide, whose ask
   *  promises the CLI still asks). */
  neverSkipPermissions?: boolean;
}

/** Asks that passed the check: the Nickname trimmed, the permission mode
 *  resolved against the office's Permission mode (`bypassPermissions` is the
 *  bypass mode, `permissionMode` any other). */
export interface CheckedLaunchAsks extends Omit<
  LaunchAsks,
  'permissionMode' | 'neverSkipPermissions' | 'officePermissionMode'
> {
  bypassPermissions: boolean;
  /** A permission mode of the provider's, the bypass one excepted. */
  permissionMode?: string;
}

/** A model name as a CLI takes it: a word of letters, digits and `._-:/@[]`,
 *  never a flag. */
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]*$/;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Check a launch's asks. No permission mode asked: the office's Permission
 * mode (or the launch's own `officePermissionMode`), as the provider maps it
 * (`launchPermissions`). A mode asked: that mode, when the provider has it and
 * ranks it at or below the office's mode (a mode it does not rank needs skip);
 * anything looser is refused. `neverSkipPermissions` takes skip away for this
 * launch.
 */
export function checkLaunchAsks(
  provider: Pick<
    HookProvider,
    | 'displayName'
    | 'permissionModes'
    | 'bypassPermissionMode'
    | 'askPermissionMode'
    | 'autoPermissionMode'
    | 'permissionModeNeeds'
  >,
  officeMode: PermissionMode,
  asks: LaunchAsks = {},
): { ok: true; asks: CheckedLaunchAsks } | { ok: false; reason: string } {
  const problem = wordsProblem(asks);
  if (problem) return { ok: false, reason: problem };
  const { permissionMode: mode, neverSkipPermissions, officePermissionMode, ...rest } = asks;
  const chosen = officePermissionMode ?? officeMode;
  const office = effectivePermissionMode(
    provider,
    neverSkipPermissions && chosen === 'skip' ? 'ask' : chosen,
  );
  const nickname = rest.nickname?.trim();
  const checked = (
    permissions: Pick<CheckedLaunchAsks, 'bypassPermissions' | 'permissionMode'>,
  ) => ({
    ok: true as const,
    asks: { ...rest, nickname, ...permissions },
  });
  if (mode === undefined) return checked(launchPermissions(provider, office));
  const modes = provider.permissionModes ?? [];
  if (!modes.includes(mode)) {
    return {
      ok: false,
      reason:
        modes.length > 0
          ? `${mode} is not a permission mode of ${provider.displayName}: use one of ${modes.join(', ')}.`
          : `${provider.displayName} takes no permission mode: leave permission_mode out.`,
    };
  }
  const needs = officeModeNeededFor(provider, mode);
  if (!isPermissionModeAtMost(needs, office)) {
    return {
      ok: false,
      reason:
        `${mode} needs the office's Permission mode at ${needs} or looser (ask < auto < skip), ` +
        `and this office's Permission mode is ${office}: only the user changes it, in Settings → ` +
        'Agents → Permission Mode. Launch with a mode at or below it, or leave permission_mode out ' +
        "to launch in the office's mode.",
    };
  }
  if (mode === provider.bypassPermissionMode) return checked({ bypassPermissions: true });
  return checked({ bypassPermissions: false, permissionMode: mode });
}

/** What is wrong with a launch's own words (Nickname, model, first message), or null. */
function wordsProblem(asks: LaunchAsks): string | null {
  if (asks.nickname !== undefined) {
    const nickname = asks.nickname.trim();
    if (!nickname) return 'A nickname needs at least one visible character: leave it out for none.';
    if (nickname.length > NICKNAME_MAX_LENGTH) {
      return `A nickname is at most ${NICKNAME_MAX_LENGTH} characters.`;
    }
    if (CONTROL_CHARS.test(nickname)) return 'A nickname is one line of plain text.';
  }
  if (asks.model !== undefined && !MODEL_NAME.test(asks.model)) {
    return `${asks.model} is not a model name (a model id or alias, like the CLI's --model takes).`;
  }
  if (asks.firstMessage?.includes('\u0000')) {
    return 'The first message cannot hold a NUL character.';
  }
  return null;
}
