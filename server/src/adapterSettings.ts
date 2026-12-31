/**
 * The per-adapter settings an office changes and reads, for both surfaces
 * (clientMessageHandler.ts and the VS Code provider alike): the adapter keys,
 * their reads, the ONE handling of the messages that set the chime, the agent
 * label and the Permission mode, and of the ones that only store a value (the
 * last seen version, Ghosts, Show Areas), and the `settingsLoaded` snapshot.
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
import { DEFAULT_DISCORD_INVITE } from '../../core/src/discordInvite.js';
import type {
  AgentLabelUpdated,
  ClientMessage,
  PermissionModeUpdated,
  SettingsLoaded,
  SoundUpdated,
} from '../../core/src/messages.js';
import {
  DEFAULT_PERMISSION_MODE,
  isPermissionMode,
  offeredPermissionModes,
  type PermissionMode,
} from '../../core/src/permissionMode.js';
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
export const KEY_SEAT_SUBAGENTS = 'pixel-agents.seatSubagents';
export const KEY_WATCH_ALL_SESSIONS = 'pixel-agents.watchAllSessions';
export const KEY_SHOW_AREAS = 'pixel-agents.showAreas';
export const KEY_UPLOAD_DIRECTORY = 'pixel-agents.uploadDirectory';
export const KEY_DISCORD_INVITE = 'pixel-agents.discordInvite';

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

/** The client message of a type. Its payload is untrusted: every field read
 *  below is still checked at run time. */
type MessageOf<K extends ClientMessage['type']> = Extract<ClientMessage, { type: K }>;

/** A key and the value to store under it. */
interface Stored {
  key: string;
  value: unknown;
}

/** The setting messages answered with the setting as it stands. */
const ADAPTER_SETTING_TYPES = [
  'setSoundEnabled',
  'setSound',
  'setAgentLabel',
  'setPermissionMode',
] as const;
type AdapterSettingType = (typeof ADAPTER_SETTING_TYPES)[number];

/** The messages that only store a value: unvalidated, never answered. */
const STORED_ONLY_TYPES = [
  'setLastSeenVersion',
  'setGhostHeadlessAgents',
  'setSeatSubagents',
  'setShowAreas',
  'setDiscordInvite',
] as const;
type StoredOnlyType = (typeof STORED_ONLY_TYPES)[number];

interface AdapterSettingMessage<M> {
  /** The value to store, or null when the message is refused. */
  accept(msg: M): Stored | null;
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
const ADAPTER_SETTING_MESSAGES: {
  readonly [K in AdapterSettingType]: AdapterSettingMessage<MessageOf<K>>;
} = {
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
    accept: (msg) =>
      isPermissionMode(msg.mode) && offeredPermissionModes(claudeProvider).includes(msg.mode)
        ? { key: KEY_PERMISSION_MODE, value: msg.mode }
        : null,
    updated: (adapter) => ({ type: 'permissionModeUpdated', mode: permissionModeOf(adapter) }),
    answersRefusal: false,
  },
};

/** What each store-only message stores, as it came (nothing is checked). */
const STORED_ONLY_MESSAGES: { readonly [K in StoredOnlyType]: (msg: MessageOf<K>) => Stored } = {
  setLastSeenVersion: (msg) => ({ key: KEY_LAST_SEEN_VERSION, value: msg.version }),
  setGhostHeadlessAgents: (msg) => ({ key: KEY_GHOST_HEADLESS_AGENTS, value: msg.enabled }),
  setSeatSubagents: (msg) => ({ key: KEY_SEAT_SUBAGENTS, value: msg.enabled }),
  setShowAreas: (msg) => ({ key: KEY_SHOW_AREAS, value: msg.enabled }),
  // Checked on the next read (parseDiscordInvite): a malformed one reads as never shown.
  setDiscordInvite: (msg) => ({ key: KEY_DISCORD_INVITE, value: msg.invite }),
};

function isOneOf<T extends string>(types: readonly T[], type: unknown): type is T {
  return (types as readonly unknown[]).includes(type);
}

export interface AdapterSettingEffects {
  /** To every office of this adapter, the sender included. */
  broadcast(message: AdapterSettingUpdate): void;
  /** To the sender alone. */
  reply(message: AdapterSettingUpdate): void;
}

/**
 * A setting message, for both surfaces; false for any other message.
 * A store-only one (`setLastSeenVersion`, `setGhostHeadlessAgents`, `setSeatSubagents`,
 * `setShowAreas`, `setDiscordInvite`) is stored as it came, and nothing is answered. A setting
 * one (`setSoundEnabled`, `setSound`, `setAgentLabel`, `setPermissionMode`),
 * accepted: stored for the adapter and every office told the setting as read
 * back, so a failed write shows the truth, not the ask. Refused (or no
 * adapter to store it in): nothing changes, and where the setting answers
 * refusals its sender alone is told the setting that stands.
 */
export function handleAdapterSettingMessage(
  msg: { readonly type?: unknown },
  adapter: StateAdapter | undefined,
  effects: AdapterSettingEffects,
): boolean {
  const { type } = msg;
  if (isOneOf(STORED_ONLY_TYPES, type)) {
    const { key, value } = storeOnly(type, msg as MessageOf<typeof type>);
    adapter?.setSetting(key, value);
    return true;
  }
  if (!isOneOf(ADAPTER_SETTING_TYPES, type)) return false;
  applySetting(ADAPTER_SETTING_MESSAGES[type], msg as MessageOf<typeof type>, adapter, effects);
  return true;
}

function storeOnly<K extends StoredOnlyType>(type: K, msg: MessageOf<K>): Stored {
  return STORED_ONLY_MESSAGES[type](msg);
}

function applySetting<M>(
  setting: AdapterSettingMessage<M>,
  msg: M,
  adapter: StateAdapter | undefined,
  effects: AdapterSettingEffects,
): void {
  const accepted = setting.accept(msg);
  if (!accepted || !adapter) {
    if (setting.answersRefusal) effects.reply(setting.updated(adapter));
    return;
  }
  adapter.setSetting(accepted.key, accepted.value);
  effects.broadcast(setting.updated(adapter));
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
    seatSubagents: adapter?.getSetting(KEY_SEAT_SUBAGENTS, false) ?? false,
    // A single boolean carrying the CLAUDE provider's preference until the
    // Settings UI grows a per-provider list -- its sole webview reader is the
    // hooks tooltip gate.
    hooksEnabled: getHooksEnabled(claudeProvider.id),
    showAreas: adapter?.getSetting(KEY_SHOW_AREAS, false) ?? false,
    permissionMode: permissionModeOf(adapter),
    offeredPermissionModes: offeredPermissionModes(claudeProvider),
    showHostDirectories: adapter?.getSetting(KEY_SHOW_HOST_DIRECTORIES, false) ?? false,
    discordInvite:
      adapter?.getSetting(KEY_DISCORD_INVITE, DEFAULT_DISCORD_INVITE) ?? DEFAULT_DISCORD_INVITE,
    ...(options.uploadDirectory ? { uploadDirectory: uploadDirectoryOf(adapter) } : {}),
  };
}
