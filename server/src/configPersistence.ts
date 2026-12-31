import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  type AgentLabelSetting,
  DEFAULT_AGENT_LABEL,
  readAgentLabelSetting,
} from '../../core/src/agentLabelSetting.js';
import {
  parseCharacterOrder,
  parseDirectoryCharacters,
} from '../../core/src/directoryCharacters.js';
import {
  DEFAULT_DISCORD_INVITE,
  type DiscordInvite,
  parseDiscordInvite,
} from '../../core/src/discordInvite.js';
import type {
  DirectoryCharacterOrder,
  ExternalAssetKind,
  ExternalAssetOrigin,
  SoundSetting,
  WorktreeBase,
} from '../../core/src/messages.js';
import {
  DEFAULT_PERMISSION_MODE,
  isPermissionMode,
  type PermissionMode,
} from '../../core/src/permissionMode.js';
import { DEFAULT_SOUND_SETTING, readSoundSetting } from '../../core/src/soundSetting.js';
import { CONFIG_FILE_NAME, EXTERNAL_ASSET_ID_HASH_CHARS, PIXEL_AGENTS_DIR } from './constants.js';
import {
  impliesLegacyReadOnly,
  noToolSettings,
  sameToolSettings,
  storedToolSettings,
  type ToolSettings,
} from './mcp/toolGroups.js';

export interface AdapterSettings {
  /** The master switch: off silences every moment of `sound`. */
  soundEnabled: boolean;
  /** The chime's volume and which moments play it (core/src/soundSetting.ts). */
  sound: SoundSetting;
  lastSeenVersion: string;
  /** How the label over each character is shown (core agentLabelSetting.ts). */
  agentLabel: AgentLabelSetting;
  ghostHeadlessAgents: boolean;
  /** Whether sub-agents sit at free workstations instead of around their lead. Off by default. */
  seatSubagents: boolean;
  watchAllSessions: boolean;
  showAreas: boolean;
  areaMappings: Record<string, string[]>;
  /** The Permission mode every launch and resume on this host runs in. An
   *  older config's `bypassPermissions` flag is read as skip (on) or the
   *  default, auto. */
  permissionMode: PermissionMode;
  /** Whether the host's own Directories (VS Code's workspace folders, standalone's
   *  start directory) are listed in the launch drawer. Off by default. */
  showHostDirectories: boolean;
  /** Where files sent to a terminal are saved (absolute, or `~/…`). Empty =
   *  the default, our own uploads folder (terminal/fileUploads.ts). */
  uploadDirectory: string;
  /** How often the Intro has shown the Discord invite here, and whether it was followed (core discordInvite.ts). */
  discordInvite: DiscordInvite;
}

/** All keys in AdapterSettings. Used by adapters to map `pixel-agents.foo` → `foo`.
 *  The hooks preference is NOT here: it is per-provider and machine-global
 *  (the hooks it governs live in one home-directory file per provider), so it
 *  lives beside `hooksConsent` at the config top level, not per namespace. */
export const ADAPTER_SETTING_KEYS = [
  'soundEnabled',
  'sound',
  'lastSeenVersion',
  'agentLabel',
  'ghostHeadlessAgents',
  'seatSubagents',
  'watchAllSessions',
  'showAreas',
  'areaMappings',
  'permissionMode',
  'showHostDirectories',
  'uploadDirectory',
  'discordInvite',
] as const;

export type AdapterSettingKey = (typeof ADAPTER_SETTING_KEYS)[number];

/** Namespaces = adapter identities sharing the same config.json file. */
export type ConfigNamespace = 'vscode' | 'standalone';

/** What the user answered a provider's consent ask with, durably. `granted` is recorded BEFORE the install writes, so
 *  it can exist with nothing on disk; `declined` means the ANSWER itself turned hooks off, the provenance a revised
 *  "Not Now" needs to know the preference is its to take back (a Settings toggle never records consent). Absent =
 *  unanswered, the ask is still open. */
export type HooksConsentState = 'granted' | 'declined';
/**
 * A user-defined Directory as persisted. Only what the user chose is stored:
 * `source` is always `user` for these (see directories.ts).
 */
export interface UserDirectory {
  name: string;
  path: string;
  /** Default characters (palette indices), highest priority first. Absent = none. */
  characters?: number[];
  /** Absent = 'priority'. */
  characterOrder?: DirectoryCharacterOrder;
  /** What its new Worktrees start from. Absent = 'head'. */
  worktreeBase?: WorktreeBase;
  /** Put before a new Worktree's name to make its branch. Absent = none. */
  worktreeBranchPrefix?: string;
}

/**
 * A host Directory's default characters, as persisted: the one thing of a host
 * row the user sets (its name and path are the host's). Kept by path, apart
 * from `directories`, so the row stays a host row; stored only while it has
 * characters.
 */
export interface HostDirectoryDefaults {
  path: string;
  /** Default characters (palette indices), highest priority first. */
  characters: number[];
  /** Absent = 'priority'. */
  characterOrder?: DirectoryCharacterOrder;
}

/** An external asset the user added, as stored (its kind and origin: the
 *  protocol's ExternalAssetKind / ExternalAssetOrigin). */
export interface ExternalAssetEntry {
  id: string;
  kind: ExternalAssetKind;
  origin: ExternalAssetOrigin;
  /** Absolute, on the host. */
  path: string;
}

export interface PixelAgentsConfig {
  vscode: AdapterSettings;
  standalone: AdapterSettings;
  /** The external assets the user added, in the order they were added (later
   *  furniture of the same id wins). Machine-wide: every office on the host
   *  loads them. Replaces `externalAssetDirectories`, migrated on read. */
  externalAssets: ExternalAssetEntry[];
  /** Per-provider consent to modify that provider's settings file (Claude:
   *  ~/.claude/settings.json). Shared across surfaces — consent is per-human
   *  per-provider, not per-adapter. A provider absent from the map has never
   *  been answered. */
  hooksConsent: Record<string, HooksConsentState>;
  /** Per-provider hooks preference, machine-global for the same reason as the
   *  consent above. A provider absent from the map takes the default (true). */
  hooksEnabled: Record<string, boolean>;
  /** User-defined Directories. Machine-wide by decision: a Directory defined
   *  from the phone shows up in VS Code and vice versa. */
  directories: UserDirectory[];
  /** The default characters of host Directories (the start directory, a
   *  workspace folder), by path. Absent = none. */
  hostDirectoryDefaults?: HostDirectoryDefaults[];
  /** Characters launched most recently, most recent first (profile indices).
   *  Machine-wide like the profiles themselves, so every office's roster
   *  agrees. See recentCharacters.ts. */
  recentCharacters: number[];
  /** The Pixel Office MCP consent: may agents this office launches use it?
   *  Absent = unanswered (launches get nothing, the Intro asks). Machine-wide,
   *  like hooks consent: it is per human, not per surface. */
  officeMcpConsent?: OfficeMcpConsentAnswer;
  /** The Pixel Office MCP's tool settings: each tool group's level (and the
   *  tools switched by hand). Absent = every group full. Machine-wide, beside
   *  the consent, so an agent has the same tools whichever surface launched it.
   *  Kept when the MCP is turned off and on. */
  officeMcpTools?: ToolSettings;
}

/** A recorded Pixel Office MCP answer (absent = unanswered). */
export type OfficeMcpConsentAnswer = 'granted' | 'declined';

const DEFAULT_ADAPTER_SETTINGS: AdapterSettings = {
  soundEnabled: true,
  sound: DEFAULT_SOUND_SETTING,
  lastSeenVersion: '',
  agentLabel: DEFAULT_AGENT_LABEL,
  ghostHeadlessAgents: false,
  seatSubagents: false,
  watchAllSessions: false,
  showAreas: false,
  areaMappings: {},
  permissionMode: DEFAULT_PERMISSION_MODE,
  showHostDirectories: false,
  uploadDirectory: '',
  discordInvite: DEFAULT_DISCORD_INVITE,
};

function getConfigFilePath(): string {
  return path.join(os.homedir(), PIXEL_AGENTS_DIR, CONFIG_FILE_NAME);
}

/** Coerce a loose object into the per-provider consent map, dropping entries whose value is not exactly 'granted' or
 *  'declined'. */
function parseHooksConsent(raw: unknown): Record<string, HooksConsentState> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, HooksConsentState> = {};
  for (const [providerId, state] of Object.entries(raw as Record<string, unknown>)) {
    if (state === 'granted' || state === 'declined') out[providerId] = state;
  }
  return out;
}

/** Coerce a loose object into the per-provider hooks-preference map, dropping non-boolean values. */
function parseHooksEnabled(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [providerId, enabled] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof enabled === 'boolean') out[providerId] = enabled;
  }
  return out;
}

/**
 * Coerce a loose object into `Record<string, string[]>`, dropping any entries
 * whose value is not an array of strings. Returns `{}` if the input isn't an
 * object. Used to defensively load Directory→area mappings from config.json,
 * which may have been hand-edited or written by an older build.
 */
export function parseAreaMappings(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const out: Record<string, string[]> = {};
  for (const [directory, labels] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof directory !== 'string') {
      continue;
    }
    if (!Array.isArray(labels)) {
      continue;
    }
    const filtered = labels.filter((l): l is string => typeof l === 'string');
    out[directory] = filtered;
  }
  return out;
}

/**
 * Coerce a loose value into `UserDirectory[]`, dropping anything that isn't an
 * object with a string name and a string path. Same defensive posture as
 * parseAreaMappings: config.json is hand-editable and may predate this field.
 */
export function parseUserDirectories(raw: unknown): UserDirectory[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: UserDirectory[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const { name, path: dirPath } = entry as { name?: unknown; path?: unknown };
    if (typeof name !== 'string' || typeof dirPath !== 'string' || dirPath.length === 0) {
      continue;
    }
    out.push(
      withDirectoryWorktrees(withDirectoryCharacters({ name, path: dirPath }, entry), entry),
    );
  }
  return out;
}

/**
 * `entry` with the default characters in `raw` (a loose object), stored only
 * when there is something to store: no defaults, no fields; the default order,
 * no `characterOrder`.
 */
export function withDirectoryCharacters(
  entry: UserDirectory,
  raw: { characters?: unknown; characterOrder?: unknown },
): UserDirectory {
  // Every other field of the entry (its Worktree settings) is kept as it is.
  const rest: UserDirectory = { ...entry };
  delete rest.characters;
  delete rest.characterOrder;
  const characters = parseDirectoryCharacters(raw.characters);
  if (characters.length === 0) return rest;
  const order = parseCharacterOrder(raw.characterOrder);
  return {
    ...rest,
    characters,
    ...(order === 'random' ? { characterOrder: order } : {}),
  };
}

/**
 * A host Directory's default characters as stored, from a loose object: its
 * path and the characters that pass `withDirectoryCharacters`, or undefined
 * when there are none to store.
 */
export function hostDirectoryDefaults(
  dirPath: string,
  raw: { characters?: unknown; characterOrder?: unknown },
): HostDirectoryDefaults | undefined {
  const { characters, characterOrder } = withDirectoryCharacters({ name: '', path: dirPath }, raw);
  if (!characters) return undefined;
  return { path: dirPath, characters, ...(characterOrder ? { characterOrder } : {}) };
}

/** The stored host Directory defaults, from a loose value: entries with no
 *  path or no characters are dropped, and with none left the field is absent. */
function hostDirectoryDefaultsOf(raw: unknown): Pick<PixelAgentsConfig, 'hostDirectoryDefaults'> {
  if (!Array.isArray(raw)) return {};
  const out: HostDirectoryDefaults[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const dirPath = (entry as { path?: unknown }).path;
    if (typeof dirPath !== 'string' || dirPath.length === 0) continue;
    const defaults = hostDirectoryDefaults(dirPath, entry);
    if (defaults) out.push(defaults);
  }
  return out.length > 0 ? { hostDirectoryDefaults: out } : {};
}

/**
 * `entry` with the Worktree settings in `raw` (a loose object), stored only
 * when they differ from the defaults: base `head`, no branch prefix. The
 * prefix is trimmed; whether git accepts it is the saver's check.
 */
export function withDirectoryWorktrees(
  entry: UserDirectory,
  raw: { worktreeBase?: unknown; worktreeBranchPrefix?: unknown },
): UserDirectory {
  const rest: UserDirectory = { ...entry };
  delete rest.worktreeBase;
  delete rest.worktreeBranchPrefix;
  const prefix =
    typeof raw.worktreeBranchPrefix === 'string' ? raw.worktreeBranchPrefix.trim() : '';
  return {
    ...rest,
    ...(raw.worktreeBase === 'fresh' ? { worktreeBase: 'fresh' as const } : {}),
    ...(prefix.length > 0 ? { worktreeBranchPrefix: prefix } : {}),
  };
}

/** The saved Permission mode, else the one an older config's Skip Permissions
 *  flag meant (on = skip, else the default, auto): migrated once, as settings are read, and
 *  written as the mode by the next write (the flag is no setting any more). */
function permissionModeFrom(obj: { permissionMode?: unknown; bypassPermissions?: unknown }) {
  if (isPermissionMode(obj.permissionMode)) return obj.permissionMode;
  return obj.bypassPermissions === true ? 'skip' : DEFAULT_PERMISSION_MODE;
}

/** Coerce a loose object into a valid AdapterSettings with defaults for missing/wrong-typed fields. */
function parseAdapterSettings(raw: unknown): AdapterSettings {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<AdapterSettings>;
  return {
    soundEnabled:
      typeof obj.soundEnabled === 'boolean'
        ? obj.soundEnabled
        : DEFAULT_ADAPTER_SETTINGS.soundEnabled,
    sound: readSoundSetting(obj.sound),
    lastSeenVersion:
      typeof obj.lastSeenVersion === 'string'
        ? obj.lastSeenVersion
        : DEFAULT_ADAPTER_SETTINGS.lastSeenVersion,
    // The retired `alwaysShowLabels` flag is migrated here, on read; the
    // next write leaves it behind.
    agentLabel: readAgentLabelSetting(obj),
    ghostHeadlessAgents:
      typeof obj.ghostHeadlessAgents === 'boolean'
        ? obj.ghostHeadlessAgents
        : DEFAULT_ADAPTER_SETTINGS.ghostHeadlessAgents,
    seatSubagents:
      typeof obj.seatSubagents === 'boolean'
        ? obj.seatSubagents
        : DEFAULT_ADAPTER_SETTINGS.seatSubagents,
    watchAllSessions:
      typeof obj.watchAllSessions === 'boolean'
        ? obj.watchAllSessions
        : DEFAULT_ADAPTER_SETTINGS.watchAllSessions,
    showAreas:
      typeof obj.showAreas === 'boolean' ? obj.showAreas : DEFAULT_ADAPTER_SETTINGS.showAreas,
    areaMappings: parseAreaMappings(obj.areaMappings),
    permissionMode: permissionModeFrom(obj),
    showHostDirectories:
      typeof obj.showHostDirectories === 'boolean'
        ? obj.showHostDirectories
        : DEFAULT_ADAPTER_SETTINGS.showHostDirectories,
    uploadDirectory:
      typeof obj.uploadDirectory === 'string'
        ? obj.uploadDirectory
        : DEFAULT_ADAPTER_SETTINGS.uploadDirectory,
    discordInvite: parseDiscordInvite(obj.discordInvite),
  };
}

/** The kinds and origins an entry may have (the protocol's ExternalAssetKind / ExternalAssetOrigin). */
const EXTERNAL_ASSET_KINDS: readonly ExternalAssetKind[] = ['pack', 'furniture', 'image'];
const EXTERNAL_ASSET_ORIGINS: readonly ExternalAssetOrigin[] = ['linked', 'imported'];

function isExternalAssetKind(v: unknown): v is ExternalAssetKind {
  return EXTERNAL_ASSET_KINDS.includes(v as ExternalAssetKind);
}

function isExternalAssetOrigin(v: unknown): v is ExternalAssetOrigin {
  return EXTERNAL_ASSET_ORIGINS.includes(v as ExternalAssetOrigin);
}

/** An external asset's id: the same for the same origin and path, so a list
 *  migrated on every read (until the next write) keeps its ids. */
export function externalAssetId(origin: ExternalAssetOrigin, assetPath: string): string {
  const hash = crypto.createHash('sha256').update(`${origin}:${assetPath}`).digest('hex');
  return `asset-${hash.slice(0, EXTERNAL_ASSET_ID_HASH_CHARS)}`;
}

/** The stored external assets, or the asset directories saved before them
 *  (`externalAssetDirectories`), each a linked pack. Junk entries are dropped. */
function parseExternalAssets(parsed: Record<string, unknown>): ExternalAssetEntry[] {
  if (Array.isArray(parsed.externalAssets)) {
    const out: ExternalAssetEntry[] = [];
    for (const raw of parsed.externalAssets as unknown[]) {
      if (!raw || typeof raw !== 'object') continue;
      const { id, kind, origin, path: assetPath } = raw as Record<string, unknown>;
      if (!isExternalAssetKind(kind) || !isExternalAssetOrigin(origin)) continue;
      if (typeof assetPath !== 'string' || assetPath === '') continue;
      if (out.some((e) => e.id === id || (e.path === assetPath && e.origin === origin))) continue;
      out.push({
        id: typeof id === 'string' && id !== '' ? id : externalAssetId(origin, assetPath),
        kind,
        origin,
        path: assetPath,
      });
    }
    return out;
  }
  const legacy = Array.isArray(parsed.externalAssetDirectories)
    ? parsed.externalAssetDirectories.filter((d): d is string => typeof d === 'string' && d !== '')
    : [];
  return [...new Set(legacy)].map((dir) => ({
    id: externalAssetId('linked', dir),
    kind: 'pack',
    origin: 'linked',
    path: dir,
  }));
}

function emptyConfig(): PixelAgentsConfig {
  return {
    vscode: { ...DEFAULT_ADAPTER_SETTINGS },
    standalone: { ...DEFAULT_ADAPTER_SETTINGS },
    externalAssets: [],
    hooksConsent: {},
    hooksEnabled: {},
    directories: [],
    recentCharacters: [],
  };
}

export function readConfig(): PixelAgentsConfig {
  const filePath = getConfigFilePath();
  try {
    if (!fs.existsSync(filePath)) {
      return emptyConfig();
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PixelAgentsConfig> & Record<string, unknown>;
    return {
      vscode: parseAdapterSettings(parsed.vscode),
      standalone: parseAdapterSettings(parsed.standalone),
      externalAssets: parseExternalAssets(parsed),
      hooksConsent: parseHooksConsent(parsed.hooksConsent),
      hooksEnabled: parseHooksEnabled(parsed.hooksEnabled),
      directories: parseUserDirectories(parsed.directories),
      recentCharacters: Array.isArray(parsed.recentCharacters)
        ? parsed.recentCharacters.filter((v): v is number => Number.isInteger(v) && v >= 0)
        : [],
      ...(parsed.officeMcpConsent === 'granted' || parsed.officeMcpConsent === 'declined'
        ? { officeMcpConsent: parsed.officeMcpConsent }
        : {}),
      ...officeMcpToolsOf(parsed as Record<string, unknown>),
      ...hostDirectoryDefaultsOf(parsed.hostDirectoryDefaults),
    };
  } catch (err) {
    console.error('[Pixel Agents] Failed to read config file:', err);
    return emptyConfig();
  }
}

// ── Per-provider hooks consent + preference ─────────────────
// The provider id keys these maps (HookProvider.id — 'claude' today). All
// writers go through readConfig→writeConfig, so a hand-edited or older file
// degrades to "unanswered"/default rather than crashing.

/** What the user durably answered this provider's ask with, or 'unanswered'. */
export function getHooksConsent(providerId: string): HooksConsentState | 'unanswered' {
  return readConfig().hooksConsent[providerId] ?? 'unanswered';
}

/** Persist the one-time approval for modifying this provider's settings file. A grant REPLACING a decline also
 *  deletes that decline's hooks-off remnant in the same write: without it, an install that then FAILS leaves a grant
 *  beside the retracted hooks-off, and a later "Not Now" (which leaves the preference alone, since the grant never
 *  wrote it) ends at unanswered + hooks-off — an ask that never returns. A successful install persists hooks-on
 *  anyway, so this only changes the failure path. */
export function grantHooksConsent(providerId: string): void {
  const cfg = readConfig();
  if (cfg.hooksConsent[providerId] !== 'granted') {
    const replacingDecline = cfg.hooksConsent[providerId] === 'declined';
    cfg.hooksConsent[providerId] = 'granted';
    if (replacingDecline) delete cfg.hooksEnabled[providerId];
    writeConfig(cfg);
  }
}

/** Record a durable decline ("Don't Ask Again"): consent 'declined' AND hooks-off, in ONE readConfig→writeConfig
 *  cycle. They are one logical answer — split across two writes, a failed second leaves a state the answer disavows
 *  (a decline with the default-on preference, or a hooks-off with no provenance). */
export function recordHooksDecline(providerId: string): void {
  const cfg = readConfig();
  if (cfg.hooksConsent[providerId] !== 'declined' || cfg.hooksEnabled[providerId] !== false) {
    cfg.hooksConsent[providerId] = 'declined';
    cfg.hooksEnabled[providerId] = false;
    writeConfig(cfg);
  }
}

/** Un-record an answer AND restore the preference default in ONE cycle — the revised-notNow revert over a decline.
 *  Both keys go together so "never answered" and "answered and reverted" are indistinguishable on disk, and no
 *  partial-write order can leave a half-reverted answer. */
export function clearHooksAnswer(providerId: string): void {
  const cfg = readConfig();
  if (providerId in cfg.hooksConsent || providerId in cfg.hooksEnabled) {
    delete cfg.hooksConsent[providerId];
    delete cfg.hooksEnabled[providerId];
    writeConfig(cfg);
  }
}

/** Un-record an answer entirely, so the ask genuinely returns. Used when the
 *  user walks the Intro back from its closing step and revises an earlier
 *  answer down to "Not Now": whatever that answer left (a grant, a decline)
 *  must go, or the consent gate reads it as asked-and-answered forever.
 *  Callers only clear a grant after any uninstall verifiably landed. */
export function clearHooksConsent(providerId: string): void {
  const cfg = readConfig();
  if (providerId in cfg.hooksConsent) {
    delete cfg.hooksConsent[providerId];
    writeConfig(cfg);
  }
}

/** The per-provider hooks preference. Absent = the default, true. */
export function getHooksEnabled(providerId: string): boolean {
  return readConfig().hooksEnabled[providerId] ?? true;
}

export function setHooksEnabled(providerId: string, enabled: boolean): void {
  const cfg = readConfig();
  if (cfg.hooksEnabled[providerId] !== enabled) {
    cfg.hooksEnabled[providerId] = enabled;
    writeConfig(cfg);
  }
}

/** Restore the provider's preference to its default (true) by REMOVING the key. Deleting rather than writing `true`
 *  keeps "never answered" and "answered and reverted" indistinguishable on disk. */
export function clearHooksEnabled(providerId: string): void {
  const cfg = readConfig();
  if (providerId in cfg.hooksEnabled) {
    delete cfg.hooksEnabled[providerId];
    writeConfig(cfg);
  }
}

/** The stored tool settings, the old read-only switch migrated
 *  (mcp/toolGroups.ts `storedToolSettings`). The old key is never kept in
 *  memory; a write puts it back only as `withReadOnlyShadow` derives it. */
function officeMcpToolsOf(
  parsed: Record<string, unknown>,
): Pick<PixelAgentsConfig, 'officeMcpTools'> {
  const tools = storedToolSettings(parsed);
  return tools ? { officeMcpTools: tools } : {};
}

// ── Pixel Office MCP consent + tool groups ──────────────────
// docs/adr/0001's rules, simpler: nothing is installed, so an answer is only
// its record. Each answer is ONE readConfig→writeConfig cycle.

/** The recorded Pixel Office MCP answer, or 'unanswered'. */
export function getOfficeMcpConsent(): OfficeMcpConsentAnswer | 'unanswered' {
  return readConfig().officeMcpConsent ?? 'unanswered';
}

/** Record an answer (the Intro's, or the Settings switch's). Returns whether
 *  the record now says so. */
export function setOfficeMcpConsent(answer: OfficeMcpConsentAnswer | 'unanswered'): boolean {
  const cfg = readConfig();
  if ((cfg.officeMcpConsent ?? 'unanswered') === answer) return true;
  if (answer === 'unanswered') delete cfg.officeMcpConsent;
  else cfg.officeMcpConsent = answer;
  return writeConfig(cfg);
}

/** The Pixel Office MCP's tool settings (nothing stored = every group full). */
export function getOfficeMcpTools(): ToolSettings {
  return readConfig().officeMcpTools ?? noToolSettings();
}

/** Apply `change` (one of mcp/toolGroups.ts's pure edits) to the stored tool
 *  settings in ONE write; nothing is written when it changes nothing. Returns
 *  whether the record now says so. */
export function updateOfficeMcpTools(change: (current: ToolSettings) => ToolSettings): boolean {
  const cfg = readConfig();
  const current = cfg.officeMcpTools ?? noToolSettings();
  const next = change(current);
  if (sameToolSettings(next, current)) return true;
  cfg.officeMcpTools = next;
  return writeConfig(cfg);
}

// ── Area mappings ───────────────────────────────────────────

/** A namespace's Area mappings (Area name → Directory names). */
export function readAreaMappings(ns: ConfigNamespace): Record<string, string[]> {
  return readConfig()[ns].areaMappings ?? {};
}

/** Replace a namespace's Area mappings in ONE readConfig→writeConfig cycle.
 *  Returns whether the write landed. */
export function writeAreaMappings(
  ns: ConfigNamespace,
  mappings: Record<string, string[]>,
): boolean {
  const cfg = readConfig();
  cfg[ns].areaMappings = mappings;
  return writeConfig(cfg);
}

/** Called on extension uninstall: return every hooks-related choice to factory state — all providers' consent and
 *  preferences cleared. Those choices belonged to an installation
 *  that no longer exists, so a future install starts from the first-run experience rather than inheriting a stale
 *  hooks-off that would skip the ask forever. */
export function resetHooksConfig(): void {
  const cfg = readConfig();
  cfg.hooksConsent = {};
  cfg.hooksEnabled = {};
  writeConfig(cfg);
}

/**
 * A COMPATIBILITY SHADOW, not a setting: what a build from before tool groups
 * must read so that rolling the office back never widens what agents may do.
 * Such a build knows only `officeMcpReadOnly` (absent = every tool on), and
 * `readConfig` drops that key, so without this the first write after an update
 * would hand an older build every changing tool where the user had allowed
 * none. While no tool group is at full, the file also says
 * `officeMcpReadOnly: true` (mcp/toolGroups.ts `impliesLegacyReadOnly`);
 * once any group is at full the key is absent. Derived here, on the way to
 * disk, and never held in memory or sent: the current code reads the key
 * only to migrate a file that has no `officeMcpTools`. Remove once no build
 * from before tool groups is in use.
 */
function withReadOnlyShadow(config: PixelAgentsConfig): object {
  return config.officeMcpTools && impliesLegacyReadOnly(config.officeMcpTools)
    ? { ...config, officeMcpReadOnly: true }
    : config;
}

/**
 * Atomically write the shared config. Never throws (most callers are
 * fire-and-forget settings writes that degrade to a console error); returns
 * whether the write landed, for callers whose success is reported to the user
 * — a Directory save must not be announced as saved when it never hit the disk.
 */
export function writeConfig(config: PixelAgentsConfig): boolean {
  const filePath = getConfigFilePath();
  const dir = path.dirname(filePath);
  try {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const json = JSON.stringify(withReadOnlyShadow(config), null, 2);
    const tmpPath = filePath + '.tmp';
    fs.writeFileSync(tmpPath, json, 'utf-8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    console.error('[Pixel Agents] Failed to write config file:', err);
    return false;
  }
}
