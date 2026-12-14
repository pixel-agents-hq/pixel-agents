/**
 * The agent label setting as an adapter keeps it (config.json, per adapter)
 * and the ONE handling of `setAgentLabel`, for both surfaces: the standalone
 * dispatch (clientMessageHandler.ts) and the VS Code panel.
 */

import type { StateAdapter } from '../../core/src/adapter.js';
import {
  type AgentLabelSetting,
  DEFAULT_AGENT_LABEL,
  parseAgentLabelSetting,
} from '../../core/src/agentLabelSetting.js';

/** The adapter setting key (configPersistence.ts `agentLabel`). */
export const KEY_AGENT_LABEL = 'pixel-agents.agentLabel';

/** The setting this adapter holds (the default where there is no adapter). */
export function storedAgentLabel(adapter: StateAdapter | undefined): AgentLabelSetting {
  return adapter?.getSetting(KEY_AGENT_LABEL, DEFAULT_AGENT_LABEL) ?? DEFAULT_AGENT_LABEL;
}

export interface AgentLabelEffects {
  /** To every office of this adapter, the sender included. */
  broadcast(message: { type: 'agentLabelUpdated'; agentLabel: AgentLabelSetting }): void;
  /** To the sender alone. */
  reply(message: { type: 'agentLabelUpdated'; agentLabel: AgentLabelSetting }): void;
}

/**
 * A `setAgentLabel`'s setting: a valid one is saved and every office told the
 * setting as read back (a failed write shows the truth, not the ask); a
 * malformed one is refused, its sender told the setting that stands, so its
 * switches snap back.
 */
export function setAgentLabel(
  adapter: StateAdapter | undefined,
  raw: unknown,
  effects: AgentLabelEffects,
): void {
  const parsed = parseAgentLabelSetting(raw);
  if (!parsed || !adapter) {
    effects.reply({ type: 'agentLabelUpdated', agentLabel: storedAgentLabel(adapter) });
    return;
  }
  adapter.setSetting(KEY_AGENT_LABEL, parsed);
  effects.broadcast({ type: 'agentLabelUpdated', agentLabel: storedAgentLabel(adapter) });
}
