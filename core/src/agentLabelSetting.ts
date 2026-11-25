/**
 * The agent label setting: how the label over each character is shown, kept
 * per adapter (`config.json` → `<adapter>.agentLabel`) and carried by
 * `settingsLoaded.agentLabel`, `setAgentLabel` and `agentLabelUpdated`.
 *
 * The ONE parser, for the server (what it stores, what it accepts) and the
 * webview (what it draws) alike. Pure: no store, no DOM.
 */

import { isRecord } from './isRecord.js';
import type { AgentLabelSetting, AgentLabelStatus } from './messages.js';

export type { AgentLabelSetting, AgentLabelStatus };

/** The glossary's statuses, in the order the Settings page lists them. An
 *  agent that has not taken a turn yet counts as Done. */
export const AGENT_LABEL_STATUSES: readonly AgentLabelStatus[] = [
  'active',
  'permissionRequest',
  'waitingForInput',
  'done',
];

/** No resting label in any status: none until a character is hovered or
 *  selected (the default, as before the setting existed). */
export const DEFAULT_AGENT_LABEL: AgentLabelSetting = { resting: { statuses: [] } };

/** What the retired "Always Show Labels" flag becomes, so an office looks as
 *  it did: on = resting in every status (the flag kept the label up on Done
 *  agents too, except while their checkmark showed); off = the default. */
export function agentLabelFromAlwaysShowLabels(alwaysShowLabels: boolean): AgentLabelSetting {
  return alwaysShowLabels
    ? { resting: { statuses: [...AGENT_LABEL_STATUSES] } }
    : DEFAULT_AGENT_LABEL;
}

function isAgentLabelStatus(value: unknown): value is AgentLabelStatus {
  return (AGENT_LABEL_STATUSES as readonly unknown[]).includes(value);
}

/**
 * The setting `raw` holds, or null when it is malformed (not the shape, or a
 * status the setting does not know). A valid one comes back canonical: each
 * status once, in `AGENT_LABEL_STATUSES` order.
 */
export function parseAgentLabelSetting(raw: unknown): AgentLabelSetting | null {
  if (!isRecord(raw) || !isRecord(raw.resting)) return null;
  const statuses = raw.resting.statuses;
  if (!Array.isArray(statuses) || !statuses.every(isAgentLabelStatus)) return null;
  return {
    resting: { statuses: AGENT_LABEL_STATUSES.filter((status) => statuses.includes(status)) },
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
