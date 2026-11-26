/**
 * The per-adapter settings an office changes and reads, for both surfaces
 * (clientMessageHandler.ts and the VS Code provider alike): the adapter keys,
 * their reads, the ONE handling of the messages that set the chime, the agent
 * label and the Permission mode, and the `settingsLoaded` snapshot.
 *
 * Reads trust the adapter: the config read already parses every setting
 * (configPersistence.ts `parseAdapterSettings`), so nothing here parses again.
 */

import type { StateAdapter } from '../../core/src/adapter.js';
import {
  type AgentLabelSetting,
  DEFAULT_AGENT_LABEL,
  parseAgentLabelSetting,
} from '../../core/src/agentLabelSetting.js';
import type {
  AgentLabelUpdated,
  PermissionModeUpdated,
  SettingsLoaded,
  SoundUpdated,
} from '../../core/src/messages.js';
import {
  DEFAULT_PERMISSION_MODE,
  offeredPermissionModes,
  type PermissionMode,
} from '../../core/src/permissionMode.js';
import type { HookProvider } from '../../core/src/provider.js';
import { DEFAULT_SOUND_SETTING, parseSoundSetting } from '../../core/src/soundSetting.js';
import { getHooksEnabled } from './configPersistence.js';
import { KEY_SHOW_HOST_DIRECTORIES } from './directories.js';
import { claudeProvider } from './providers/index.js';
import { resolveUploadDirectory } from './terminal/fileUploads.js';

// ── The adapter keys, both surfaces (FileStateAdapter strips the prefix) ──
export const KEY_SOUND_ENABLED = 'pixel-agents.soundEnabled';
export const KEY_SOUND = 'pixel-agents.sound';
export const KEY_AGENT_LABEL = 'pixel-agents.agentLabel';
/** The host's Permission mode (Settings → Agents), read by every launch. */
export const KEY_PERMISSION_MODE = 'pixel-agents.permissionMode';
export const KEY_LAST_SEEN_VERSION = 'pixel-agents.lastSeenVersion';
export const KEY_GHOST_HEADLESS_AGENTS = 'pixel-agents.ghostHeadlessAgents';
export const KEY_WATCH_ALL_SESSIONS = 'pixel-agents.watchAllSessions';
export const KEY_SHOW_AREAS = 'pixel-agents.showAreas';
export const KEY_UPLOAD_DIRECTORY = 'pixel-agents.uploadDirectory';

// ── Reads ──

/** The adapter's chime settings as stored. */
export function soundSettingsOf(adapter: StateAdapter | undefined): Omit<SoundUpdated, 'type'> {
  return {
    soundEnabled: adapter?.getSetting(KEY_SOUND_ENABLED, true) ?? true,
    sound: adapter?.getSetting(KEY_SOUND, DEFAULT_SOUND_SETTING) ?? DEFAULT_SOUND_SETTING,
  };
}

/** The agent label setting this adapter holds (the default where there is no adapter). */
export function storedAgentLabel(adapter: StateAdapter | undefined): AgentLabelSetting {
  return adapter?.getSetting(KEY_AGENT_LABEL, DEFAULT_AGENT_LABEL) ?? DEFAULT_AGENT_LABEL;
}

/** The office's Permission mode, as persisted: the ONE place a launch reads it. */
export function permissionModeOf(adapter: StateAdapter | undefined): PermissionMode {
  return (
    adapter?.getSetting(KEY_PERMISSION_MODE, DEFAULT_PERMISSION_MODE) ?? DEFAULT_PERMISSION_MODE
  );
}

/** Where files sent to a terminal are saved on this host, absolute: the
 *  user's setting, else our own uploads folder (terminal/fileUploads.ts). */
export function uploadDirectoryOf(adapter: StateAdapter | undefined): string {
  return resolveUploadDirectory(adapter?.getSetting(KEY_UPLOAD_DIRECTORY, '') ?? '');
}

// ── The messages that set them ──

/** What a setting message answers with: the setting as it stands. */
export type AdapterSettingUpdate = SoundUpdated | AgentLabelUpdated | PermissionModeUpdated;

interface AdapterSettingMessage {
  /** The value to store, or null when the message is refused. */
  accept(
    msg: { readonly [key: string]: unknown },
    provider: HookProvider,
  ): { key: string; value: unknown } | null;
  /** The setting as stored now, read back. */
  updated(adapter: StateAdapter | undefined): AdapterSettingUpdate;
  /** Whether a refused message is answered to its sender with `updated`, so
   *  its controls snap back (else it is dropped silently). */
  answersRefusal: boolean;
}

const soundUpdated = (adapter: StateAdapter | undefined): SoundUpdated => ({
  type: 'soundUpdated',
  ...soundSettingsOf(adapter),
});

/** Each setting message, by its client message type. */
const ADAPTER_SETTING_MESSAGES: Readonly<Record<string, AdapterSettingMessage>> = {
  // The chime's master switch.
  setSoundEnabled: {
    accept: (msg) =>
      typeof msg.enabled === 'boolean' ? { key: KEY_SOUND_ENABLED, value: msg.enabled } : null,
    updated: soundUpdated,
    answersRefusal: false,
  },
  // The sound setting, whole: volume and moments.
  setSound: {
    accept: (msg) => {
      const sound = parseSoundSetting(msg.sound);
      return sound ? { key: KEY_SOUND, value: sound } : null;
    },
    updated: soundUpdated,
    answersRefusal: true,
  },
  setAgentLabel: {
    accept: (msg) => {
      const agentLabel = parseAgentLabelSetting(msg.agentLabel);
      return agentLabel ? { key: KEY_AGENT_LABEL, value: agentLabel } : null;
    },
    updated: (adapter) => ({ type: 'agentLabelUpdated', agentLabel: storedAgentLabel(adapter) }),
    answersRefusal: true,
  },
  // Only a mode the launching provider offers (no auto for a CLI without one).
  // Every launch reads the persisted mode, so every office must show it: a
  // second tab still reading "ask" would launch in skip regardless.
  setPermissionMode: {
    accept: (msg, provider) =>
      offeredPermissionModes(provider).includes(msg.mode as PermissionMode)
        ? { key: KEY_PERMISSION_MODE, value: msg.mode }
        : null,
    updated: (adapter) => ({ type: 'permissionModeUpdated', mode: permissionModeOf(adapter) }),
    answersRefusal: false,
  },
};

export interface AdapterSettingEffects {
  /** To every office of this adapter, the sender included. */
  broadcast(message: AdapterSettingUpdate): void;
  /** To the sender alone. */
  reply(message: AdapterSettingUpdate): void;
}

/**
 * A setting message (`setSoundEnabled`, `setSound`, `setAgentLabel`,
 * `setPermissionMode`), for both surfaces; false for any other message.
 * Accepted: stored for the adapter and every office told the setting as read
 * back, so a failed write shows the truth, not the ask. Refused (or no
 * adapter to store it in): nothing changes, and where the setting answers
 * refusals its sender alone is told the setting that stands.
 */
export function handleAdapterSettingMessage(
  received: object,
  adapter: StateAdapter | undefined,
  effects: AdapterSettingEffects,
): boolean {
  const msg = received as { readonly type?: unknown; readonly [key: string]: unknown };
  if (typeof msg.type !== 'string' || !Object.hasOwn(ADAPTER_SETTING_MESSAGES, msg.type)) {
    return false;
  }
  const setting = ADAPTER_SETTING_MESSAGES[msg.type];
  const accepted = setting.accept(msg, claudeProvider);
  if (!accepted || !adapter) {
    if (setting.answersRefusal) effects.reply(setting.updated(adapter));
    return true;
  }
  adapter.setSetting(accepted.key, accepted.value);
  effects.broadcast(setting.updated(adapter));
  return true;
}

// ── The snapshot ──

/**
 * The `settingsLoaded` snapshot, both surfaces: sent as an office opens (and,
 * standalone, re-sent to a client whose change was refused, so its control
 * snaps back). `extensionVersion` is the surface's own; `uploadDirectory` is
 * carried only where files can be sent to a terminal (standalone).
 */
export function settingsSnapshot(
  adapter: StateAdapter | undefined,
  options: { extensionVersion: string; uploadDirectory?: boolean },
): SettingsLoaded {
  return {
    type: 'settingsLoaded',
    ...soundSettingsOf(adapter),
    lastSeenVersion: adapter?.getSetting(KEY_LAST_SEEN_VERSION, '') ?? '',
    extensionVersion: options.extensionVersion,
    watchAllSessions: adapter?.getSetting(KEY_WATCH_ALL_SESSIONS, false) ?? false,
    agentLabel: storedAgentLabel(adapter),
    ghostHeadlessAgents: adapter?.getSetting(KEY_GHOST_HEADLESS_AGENTS, false) ?? false,
    // A single boolean carrying the CLAUDE provider's preference until the
    // Settings UI grows a per-provider list -- its sole webview reader is the
    // hooks tooltip gate.
    hooksEnabled: getHooksEnabled(claudeProvider.id),
    showAreas: adapter?.getSetting(KEY_SHOW_AREAS, false) ?? false,
    permissionMode: permissionModeOf(adapter),
    offeredPermissionModes: offeredPermissionModes(claudeProvider),
    showHostDirectories: adapter?.getSetting(KEY_SHOW_HOST_DIRECTORIES, false) ?? false,
    ...(options.uploadDirectory ? { uploadDirectory: uploadDirectoryOf(adapter) } : {}),
  };
}
