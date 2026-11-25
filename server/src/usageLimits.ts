/**
 * The account's plan usage, for the office's usage bars: the last report each
 * provider's usage bridge sent, kept in ~/.pixel-agents/usage-limits.json so a
 * restarted server still has it (reports only arrive while a CLI session is
 * open). Shared by both surfaces.
 *
 * Usage is the operator's account data, so it goes to privileged clients only:
 * the handshake sends it only to them and httpServer drops these broadcasts on
 * read-only sockets (PRIVILEGED_BROADCAST_TYPES).
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isDeepStrictEqual } from 'util';

import type { UsageBridgeStatus, UsageLimits, UsageWindow } from '../../core/src/messages.js';
import type { HookProvider, ReportedUsage } from '../../core/src/provider.js';
import {
  PIXEL_AGENTS_DIR,
  USAGE_LIMITS_FILE_NAME,
  USAGE_UNCHANGED_REFRESH_MS,
  USAGE_WINDOW_GONE_AFTER_REPORTS,
} from './constants.js';
import { writeJsonAtomic } from './jsonFileWatcher.js';
import { hookProviders } from './providers/index.js';
import { isRecord } from './serverConfig.js';

/** A provider's last report: its windows and when it arrived (epoch ms). */
interface StoredUsage extends ReportedUsage {
  updatedAt: number;
  /** Per window still kept: the reports in a row, since it reset, that came without it. */
  missed?: Partial<Record<WindowKey, number>>;
}

const WINDOW_KEYS = ['fiveHour', 'sevenDay'] as const;
type WindowKey = (typeof WINDOW_KEYS)[number];

/** Wire message types only privileged sockets receive. */
export const PRIVILEGED_BROADCAST_TYPES: ReadonlySet<string> = new Set([
  'usageLimits',
  'usageBridgeStatus',
  // A Worktree's branch, size and pending decision: the operator's to act on.
  'worktreesLoaded',
  // Who may act on the office through the Pixel Office MCP: the operator's setting.
  'officeMcpStatus',
  // The tutorial's offer and progress: only an office that may start or skip it.
  'tutorialStatus',
  // The operator's PC shells (which PC, which Directory): a view-only office
  // sees the agents, never the shells.
  'pcShellsLoaded',
  // The external assets' paths on the host and what each holds: a view-only
  // office gets the art they add, never the list.
  'externalAssetsLoaded',
  // A Pixel Office MCP agent's picture of the layout: drawn by an office that
  // may act, so a read-only one can't answer with a picture of its own making.
  'layoutPictureRequest',
]);

let cache: Record<string, StoredUsage> | null = null;

function usageFilePath(): string {
  return path.join(os.homedir(), PIXEL_AGENTS_DIR, USAGE_LIMITS_FILE_NAME);
}

function isWindow(value: unknown): value is UsageWindow {
  if (!isRecord(value)) return false;
  const { usedPercentage, resetsAt } = value;
  return (
    typeof usedPercentage === 'number' &&
    Number.isFinite(usedPercentage) &&
    typeof resetsAt === 'number' &&
    Number.isFinite(resetsAt)
  );
}

/** Parse the file's content, keeping only well-formed entries. */
function parseStored(raw: unknown): Record<string, StoredUsage> {
  const out: Record<string, StoredUsage> = {};
  if (!isRecord(raw)) return out;
  for (const [id, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue;
    const { fiveHour, sevenDay, updatedAt, missed } = entry;
    if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) continue;
    const counts: Partial<Record<WindowKey, number>> = {};
    if (isRecord(missed)) {
      for (const key of WINDOW_KEYS) {
        const count = missed[key];
        if (typeof count === 'number' && Number.isInteger(count) && count > 0) counts[key] = count;
      }
    }
    out[id] = {
      updatedAt,
      ...(isWindow(fiveHour) ? { fiveHour } : {}),
      ...(isWindow(sevenDay) ? { sevenDay } : {}),
      ...(Object.keys(counts).length > 0 ? { missed: counts } : {}),
    };
  }
  return out;
}

function stored(): Record<string, StoredUsage> {
  if (cache) return cache;
  try {
    cache = parseStored(JSON.parse(fs.readFileSync(usageFilePath(), 'utf-8')));
  } catch {
    cache = {}; // absent or unreadable: no usage known yet
  }
  return cache;
}

/**
 * Take one report from a provider's usage bridge. Returns true when the office
 * should hear about it: the numbers moved, or the last word is old enough that
 * "updated N min ago" would mislead. A status line runs on every assistant
 * message, so identical reports in between are dropped, not written.
 *
 * A window missing from the report keeps its last value: Claude Code drops a
 * window once it resets, and the client already shows a window past its reset
 * time as full. But a plan can stop having a window altogether (one with no
 * 5-hour limit reports the weekly one alone), so a window that has reset and
 * then stays out of USAGE_WINDOW_GONE_AFTER_REPORTS reports in a row is
 * dropped: what the office shows follows what is reported, not a plan's name.
 */
export function recordUsageReport(
  provider: HookProvider,
  raw: unknown,
  now: number = Date.now(),
): boolean {
  const limits = provider.usageBridge?.normalizeReport(raw);
  if (!limits) return false;
  const all = stored();
  const prev = all[provider.id];
  const next: StoredUsage = { updatedAt: now };
  const missed: Partial<Record<WindowKey, number>> = {};
  for (const key of WINDOW_KEYS) {
    const reported = limits[key];
    const kept = prev?.[key];
    if (reported) next[key] = reported;
    else if (kept && kept.resetsAt * 1000 > now) next[key] = kept;
    else if (kept) {
      const count = (prev?.missed?.[key] ?? 0) + 1;
      if (count >= USAGE_WINDOW_GONE_AFTER_REPORTS) continue; // No longer part of the plan.
      next[key] = kept;
      missed[key] = count;
    }
  }
  if (Object.keys(missed).length > 0) next.missed = missed;
  const moved = !isDeepStrictEqual(windowsOf(prev), windowsOf(next));
  if (!moved && prev && now - prev.updatedAt < USAGE_UNCHANGED_REFRESH_MS) {
    // Nothing for the office, but the count of reports without a window is kept.
    if (!isDeepStrictEqual(prev.missed, next.missed)) {
      all[provider.id] = { ...next, updatedAt: prev.updatedAt };
      save(all);
    }
    return false;
  }
  all[provider.id] = next;
  save(all);
  return true;
}

/** An entry's windows alone. */
function windowsOf(entry: StoredUsage | undefined): ReportedUsage {
  return {
    ...(entry?.fiveHour ? { fiveHour: entry.fiveHour } : {}),
    ...(entry?.sevenDay ? { sevenDay: entry.sevenDay } : {}),
  };
}

function save(all: Record<string, StoredUsage>): void {
  try {
    writeJsonAtomic(usageFilePath(), all);
  } catch (err) {
    // The office still gets the report; only a restart would lose it.
    console.error('[Pixel Agents] Could not save usage limits:', err);
  }
}

/** The `usageLimits` message for a provider (no windows when none is known). */
export function usageLimitsMessage(providerId: string): UsageLimits {
  const entry = stored()[providerId];
  return {
    type: 'usageLimits',
    providerId,
    ...windowsOf(entry),
    ...(entry ? { updatedAt: entry.updatedAt } : {}),
  };
}

/** The Intro's line for a usage bridge that brings none of its own. */
export function usageBridgeFallbackSummary(provider: Pick<HookProvider, 'displayName'>): string {
  return `See how much of your ${provider.displayName} plan's limits is left.`;
}

/** The `usageBridgeStatus` message: install state, plus why a change failed. */
export function usageBridgeStatusMessage(
  provider: HookProvider,
  error?: string,
): UsageBridgeStatus {
  return {
    type: 'usageBridgeStatus',
    providerId: provider.id,
    providerName: provider.displayName,
    installed: provider.usageBridge?.isInstalled() ?? false,
    summary: provider.usageBridge?.summary ?? usageBridgeFallbackSummary(provider),
    disclosure: provider.usageBridge?.disclosure ?? '',
    ...(error ? { error } : {}),
  };
}

/** What a privileged office is told about usage when it connects: for each
 *  provider with a usage bridge, in registration order, its install state and
 *  then its last known usage. Both surfaces' handshakes send exactly this. */
export function usageSnapshotMessages(): Array<UsageBridgeStatus | UsageLimits> {
  return hookProviders
    .filter((provider) => provider.usageBridge)
    .flatMap((provider) => [usageBridgeStatusMessage(provider), usageLimitsMessage(provider.id)]);
}

/**
 * Carry out the Usage Bars toggle: install (the click IS the consent — the
 * disclosure was on screen) or restore the user's status line. Never rejects;
 * answers with the ACTUAL install state and, on failure, the reason, so the
 * checkbox never shows an intent the file doesn't hold.
 */
export async function applyUsageBridgeChoice(
  provider: HookProvider,
  packageRoot: string | undefined,
  enabled: boolean,
): Promise<UsageBridgeStatus> {
  const bridge = provider.usageBridge;
  if (!bridge) return usageBridgeStatusMessage(provider);
  try {
    if (enabled) {
      if (!packageRoot) throw new Error('This server cannot install the usage bridge.');
      await bridge.install(packageRoot);
    } else {
      await bridge.uninstall();
    }
    return usageBridgeStatusMessage(provider);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`[Pixel Agents] ${reason}`);
    return usageBridgeStatusMessage(provider, reason);
  }
}

/** Tests only: forget the cached file content. */
export function resetUsageLimitsCacheForTests(): void {
  cache = null;
}
