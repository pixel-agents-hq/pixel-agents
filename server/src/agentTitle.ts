import type { HookProvider } from '../../core/src/provider.js';
import type { AgentStateStore } from './agentStateStore.js';
import { AGENT_TITLE_REFRESH_INTERVAL_MS } from './constants.js';
import type { AgentState } from './types.js';

/**
 * Each agent's session title — the line naming the session on the label over
 * its character.
 *
 * The title is the provider's reading of the agent's transcript
 * (`HookProvider.conversationTitle`, the sidebar's conversation titles too),
 * so shared code never sees a title record. It is read when watching starts
 * (`startFileWatching`: launch, adoption, restore, and the new file of a
 * /clear) and again, at most every AGENT_TITLE_REFRESH_INTERVAL_MS, while the
 * transcript grows (`readNewLines` marks it stale, whoever called it). A
 * Teammate (an agent with a lead or a teammate name) and a watched
 * Sub-agent's shadow agent get none: their labels already name them.
 */

/** The `agentTitle` message for an agent; `title` is absent when it has none. */
export function agentTitleMessage(id: number, agent: AgentState): Record<string, unknown> {
  return { type: 'agentTitle', id, title: agent.sessionTitle };
}

/**
 * Read the agent's title from its transcript now, and broadcast `agentTitle`
 * when it differs from the one last sent (a title that went away included).
 *
 * @param now The time of this read (ms epoch), kept for the throttle.
 */
export function refreshAgentTitle(
  agentId: number,
  agents: AgentStateStore,
  provider?: HookProvider | null,
  now: number = Date.now(),
): void {
  const agent = agents.get(agentId);
  if (!agent) return;
  agent.titleStale = false;
  agent.titleReadAt = now;
  const named = agent.leadAgentId !== undefined || (!!agent.agentName && !agent.isTeamLead);
  const title =
    !named && agent.jsonlFile ? provider?.conversationTitle?.(agent.jsonlFile) : undefined;
  if (title === agent.sessionTitle) return;
  agent.sessionTitle = title;
  agents.broadcast(agentTitleMessage(agentId, agent));
}

/**
 * The file watcher's poll: re-read a stale title (the transcript grew since
 * the last read) once AGENT_TITLE_REFRESH_INTERVAL_MS has passed since that
 * read. A stale title left by the throttle is read by a later poll, so the
 * last record of a turn is never missed.
 */
export function pollAgentTitle(
  agentId: number,
  agents: AgentStateStore,
  provider?: HookProvider | null,
  now: number = Date.now(),
): void {
  const agent = agents.get(agentId);
  if (!agent?.titleStale) return;
  if (now - (agent.titleReadAt ?? 0) < AGENT_TITLE_REFRESH_INTERVAL_MS) return;
  refreshAgentTitle(agentId, agents, provider, now);
}
