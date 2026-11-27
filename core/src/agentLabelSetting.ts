/**
 * The agent label setting: how the label over each character is shown, kept
 * per adapter (`config.json` → `<adapter>.agentLabel`) and carried by
 * `settingsLoaded.agentLabel`, `setAgentLabel` and `agentLabelUpdated`.
 *
 * The ONE parser, for the server (what it stores, what it accepts) and the
 * webview (what it draws) alike. Pure: no store, no DOM.
 */

import { isRecord } from './isRecord.js';
import type {
  AgentLabelOpacity,
  AgentLabelPart,
  AgentLabelSetting,
  AgentLabelSize,
  AgentLabelStatus,
} from './messages.js';

export type {
  AgentLabelOpacity,
  AgentLabelPart,
  AgentLabelSetting,
  AgentLabelSize,
  AgentLabelStatus,
};

/** The glossary's statuses, in the order the Settings page lists them. An
 *  agent that has not taken a turn yet counts as Done. */
export const AGENT_LABEL_STATUSES: readonly AgentLabelStatus[] = [
  'active',
  'permissionRequest',
  'waitingForInput',
  'done',
];

/** A label's seven parts, in the order the Settings page lists them. */
export const AGENT_LABEL_PARTS: readonly AgentLabelPart[] = [
  'dot',
  'name',
  'teamRole',
  'activity',
  'directory',
  'branch',
  'gauge',
];

/** The label's sizes, smallest first. */
export const AGENT_LABEL_SIZES: readonly AgentLabelSize[] = ['small', 'normal', 'large'];

/** A resting label's opacity steps, in percent, faintest first. */
export const AGENT_LABEL_OPACITIES: readonly AgentLabelOpacity[] = [50, 75, 100];

/** The default: no resting label in any status (none until a character is
 *  hovered or selected, as before the setting existed), every part in both
 *  forms, the normal size, resting labels at 75%, the "…" speech bubble (a
 *  permission request's, and an agent's that waits for input) shown. */
export const DEFAULT_AGENT_LABEL: AgentLabelSetting = {
  resting: { statuses: [], parts: [...AGENT_LABEL_PARTS] },
  hovered: { parts: [...AGENT_LABEL_PARTS] },
  size: 'normal',
  restingOpacity: 75,
  permissionBubble: true,
};

/** What the retired "Always Show Labels" flag becomes, so an office looks as
 *  it did: on = resting in every status (the flag kept the label up on Done
 *  agents too, except while their checkmark showed), with every part, at 75%;
 *  off = the default. */
export function agentLabelFromAlwaysShowLabels(alwaysShowLabels: boolean): AgentLabelSetting {
  return alwaysShowLabels
    ? {
        ...DEFAULT_AGENT_LABEL,
        resting: { ...DEFAULT_AGENT_LABEL.resting, statuses: [...AGENT_LABEL_STATUSES] },
      }
    : DEFAULT_AGENT_LABEL;
}

/** `raw` as a subset of `known`, canonical (each once, in `known`'s order);
 *  `fallback` when it is absent; null when it is not a list of known values. */
function parseSubset<T>(raw: unknown, known: readonly T[], fallback: readonly T[]): T[] | null {
  if (raw === undefined) return [...fallback];
  if (!Array.isArray(raw) || !raw.every((v) => (known as readonly unknown[]).includes(v))) {
    return null;
  }
  return known.filter((value) => raw.includes(value));
}

/** `raw` when it is one of `known`; `fallback` when absent; null otherwise. */
function parseOneOf<T>(raw: unknown, known: readonly T[], fallback: T): T | null {
  if (raw === undefined) return fallback;
  return (known as readonly unknown[]).includes(raw) ? (raw as T) : null;
}

/**
 * The setting `raw` holds, or null when it is malformed (not the shape, or a
 * status, part, size or opacity the setting does not know, or a permission
 * bubble switch that is not a boolean). A field left out takes its default,
 * so a setting saved before the parts, size, opacity and permission bubble
 * existed (`{ resting: { statuses } }`) reads with the defaults for them. A
 * valid one comes back canonical: each status and part once, in
 * `AGENT_LABEL_STATUSES` / `AGENT_LABEL_PARTS` order.
 */
export function parseAgentLabelSetting(raw: unknown): AgentLabelSetting | null {
  // The statuses were the setting's first field: never optional.
  if (!isRecord(raw) || !isRecord(raw.resting) || raw.resting.statuses === undefined) return null;
  const hovered = raw.hovered === undefined ? {} : raw.hovered;
  if (!isRecord(hovered)) return null;
  const d = DEFAULT_AGENT_LABEL;
  const statuses = parseSubset(raw.resting.statuses, AGENT_LABEL_STATUSES, []);
  const restingParts = parseSubset(raw.resting.parts, AGENT_LABEL_PARTS, d.resting.parts);
  const hoveredParts = parseSubset(hovered.parts, AGENT_LABEL_PARTS, d.hovered.parts);
  const size = parseOneOf(raw.size, AGENT_LABEL_SIZES, d.size);
  const restingOpacity = parseOneOf(raw.restingOpacity, AGENT_LABEL_OPACITIES, d.restingOpacity);
  const permissionBubble = parseOneOf(raw.permissionBubble, [true, false], d.permissionBubble);
  if (!statuses || !restingParts || !hoveredParts || !size || !restingOpacity) return null;
  if (permissionBubble === null) return null;
  return {
    resting: { statuses, parts: restingParts },
    hovered: { parts: hoveredParts },
    size,
    restingOpacity,
    permissionBubble,
  };
}

/**
 * The setting as stored, read: a valid `agentLabel` as it stands, else the
 * retired `alwaysShowLabels` flag migrated (`agentLabelFromAlwaysShowLabels`),
 * else the default. `stored` is one adapter's section of the config.
 */
export function readAgentLabelSetting(stored: {
  agentLabel?: unknown;
  alwaysShowLabels?: unknown;
}): AgentLabelSetting {
  const parsed = parseAgentLabelSetting(stored.agentLabel);
  if (parsed) return parsed;
  if (typeof stored.alwaysShowLabels === 'boolean') {
    return agentLabelFromAlwaysShowLabels(stored.alwaysShowLabels);
  }
  return DEFAULT_AGENT_LABEL;
}
