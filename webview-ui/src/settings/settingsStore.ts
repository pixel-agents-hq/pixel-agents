/**
 * The per-adapter settings the server keeps for this office, as this office
 * knows them, outside React (like officeMcp/officeMcpStore.ts): the chime's
 * master switch and sound setting, the agent label setting, the Permission
 * mode with the modes the host's CLI offers, General's switches (Watch All
 * Sessions, Ghosts, Show Areas, the host's Directories) and where sent files
 * are saved.
 *
 * The server's word (`settingsLoaded`, then each `…Updated` broadcast to every
 * office of the adapter, a refused change's answer included), or this
 * office's own change on its way there (`setOwnSettings`, by
 * settings/useSettings.ts, which sends it): drawn at once, settled by the
 * broadcast that follows.
 */

import {
  type AgentLabelSetting,
  DEFAULT_AGENT_LABEL,
  parseAgentLabelSetting,
} from '../../../core/src/agentLabelSetting.js';
import type { SoundSetting } from '../../../core/src/messages.js';
import {
  DEFAULT_PERMISSION_MODE,
  isPermissionMode,
  type PermissionMode,
} from '../../../core/src/permissionMode.js';
import { DEFAULT_SOUND_SETTING, parseSoundSetting } from '../../../core/src/soundSetting.js';

export interface OfficeSettings {
  /** The chime's master switch, over `sound`. */
  soundEnabled: boolean;
  /** The chime's volume and moments. */
  sound: SoundSetting;
  /** How agent labels are shown (Settings → Agents → Labels). */
  agentLabel: AgentLabelSetting;
  /** The host's Permission mode; the host applies it at launch. */
  permissionMode: PermissionMode;
  /** The modes the host's CLI can launch in; empty until the snapshot arrives. */
  offeredPermissionModes: readonly PermissionMode[];
  /** Whether sessions started anywhere on the machine are brought in. */
  watchAllSessions: boolean;
  /** Whether Headless agents render translucent (the renderer reads it every frame). */
  ghostHeadlessAgents: boolean;
  /** Whether a sub-agent that starts takes a free workstation (OfficeState.addSubagent). */
  seatSubagents: boolean;
  /** Whether the Areas overlay shows outside the Areas edit tool. */
  showAreas: boolean;
  /** Whether the launch drawer lists the host's own Directories. */
  showHostDirectories: boolean;
  /** Where the host saves files sent to a terminal; null until a snapshot
   *  carries it (standalone only). A new object on every snapshot, so a
   *  refused path snaps the field back. */
  uploadDirectory: { path: string } | null;
}

const DEFAULTS: OfficeSettings = {
  soundEnabled: true,
  sound: { ...DEFAULT_SOUND_SETTING },
  agentLabel: DEFAULT_AGENT_LABEL,
  permissionMode: DEFAULT_PERMISSION_MODE,
  offeredPermissionModes: [],
  watchAllSessions: false,
  ghostHeadlessAgents: false,
  seatSubagents: false,
  showAreas: false,
  showHostDirectories: false,
  uploadDirectory: null,
};

let settings: OfficeSettings = DEFAULTS;
const listeners = new Set<() => void>();

/** The chime's settings from a message: a master switch that is not a boolean
 *  keeps the one held; a sound setting that does not validate reads as the
 *  defaults. */
function soundOf(soundEnabled: unknown, sound: unknown): Partial<OfficeSettings> {
  return {
    soundEnabled: typeof soundEnabled === 'boolean' ? soundEnabled : settings.soundEnabled,
    sound: parseSoundSetting(sound) ?? { ...DEFAULT_SOUND_SETTING },
  };
}

/** The agent label setting from a message, when it validates (else nothing changes). */
function agentLabelOf(raw: unknown): Partial<OfficeSettings> {
  const agentLabel = parseAgentLabelSetting(raw);
  return agentLabel ? { agentLabel } : {};
}

/** The snapshot's switches that are booleans (one that is not keeps the one held). */
const SNAPSHOT_SWITCHES = [
  'watchAllSessions',
  'ghostHeadlessAgents',
  'seatSubagents',
  'showAreas',
  'showHostDirectories',
] as const;

function switchesOf(msg: { [key: string]: unknown }): Partial<OfficeSettings> {
  const change: Partial<OfficeSettings> = {};
  for (const key of SNAPSHOT_SWITCHES) {
    const value = msg[key];
    if (typeof value === 'boolean') change[key] = value;
  }
  return change;
}

/**
 * Take a settings message (useExtensionMessages). Returns whether the message
 * was wholly this store's: `soundUpdated`, `agentLabelUpdated` and
 * `permissionModeUpdated` are; `settingsLoaded` is read for these settings
 * and false returned, since its other fields belong to the rest of the office.
 */
export function handleSettingsMessage(msg: { type?: unknown; [key: string]: unknown }): boolean {
  if (msg.type === 'settingsLoaded') {
    update({
      ...soundOf(msg.soundEnabled, msg.sound),
      ...agentLabelOf(msg.agentLabel),
      ...(isPermissionMode(msg.permissionMode) ? { permissionMode: msg.permissionMode } : {}),
      ...(Array.isArray(msg.offeredPermissionModes)
        ? { offeredPermissionModes: msg.offeredPermissionModes.filter(isPermissionMode) }
        : {}),
      ...switchesOf(msg),
      ...(typeof msg.uploadDirectory === 'string'
        ? { uploadDirectory: { path: msg.uploadDirectory } }
        : {}),
    });
    return false;
  }
  if (msg.type === 'soundUpdated') {
    // This office's change, another office's, or a refused one put back.
    update(soundOf(msg.soundEnabled, msg.sound));
    return true;
  }
  if (msg.type === 'agentLabelUpdated') {
    // This office's change or another's (every office of the adapter hears it).
    update(agentLabelOf(msg.agentLabel));
    return true;
  }
  if (msg.type === 'permissionModeUpdated') {
    // Another office (or this one) changed the host's Permission mode: every
    // launch uses it, so the Settings row must show it.
    if (isPermissionMode(msg.mode)) update({ permissionMode: msg.mode });
    return true;
  }
  return false;
}

/** This office's own change, drawn before the server's answer (the caller sends it). */
export function setOwnSettings(
  change: Partial<Omit<OfficeSettings, 'offeredPermissionModes' | 'uploadDirectory'>>,
): void {
  update(change);
}

/** The settings as held; the same object until something changes them. */
export function officeSettings(): OfficeSettings {
  return settings;
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function update(change: Partial<OfficeSettings>): void {
  settings = { ...settings, ...change };
  for (const l of listeners) l();
}

/** Tests only: back to the defaults. */
export function resetSettingsStoreForTests(): void {
  settings = DEFAULTS;
}
