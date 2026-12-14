import type { AgentStateStore } from './agentStateStore.js';
import { PERMISSION_TIMER_DELAY_MS } from './constants.js';
import { hasPromotedBackgroundAgent } from './teamUtils.js';
import type { AgentState } from './types.js';

/**
 * Drops the agent's foreground activity (background agents are kept and
 * re-sent) and says what its turn is now. `starts`: a prompt was read, a turn
 * begins. `over`: the session itself was replaced (/clear, /resume), which
 * starts no turn: an agent at rest stays as the offices know it, and one that
 * was mid-turn is done.
 */
export function clearAgentActivity(
  agent: AgentState | undefined,
  agentId: number,
  agents: AgentStateStore,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
  turn: 'starts' | 'over' = 'starts',
): void {
  if (!agent) return;

  // Preserve background agent tools — only clear foreground state.
  // The subagent maps are keyed by parentToolId; deleting a non-parent key is a
  // safe no-op, so no tool-name check is needed here.
  if (agent.backgroundSpawns.size > 0) {
    for (const toolId of agent.activeToolIds) {
      if (agent.backgroundSpawns.has(toolId)) continue;
      agent.activeToolIds.delete(toolId);
      agent.activeToolStatuses.delete(toolId);
      agent.activeToolNames.delete(toolId);
      agent.activeSubagentToolIds.delete(toolId);
      agent.activeSubagentToolNames.delete(toolId);
    }
  } else {
    agent.activeToolIds.clear();
    agent.activeToolStatuses.clear();
    agent.activeToolNames.clear();
    agent.activeSubagentToolIds.clear();
    agent.activeSubagentToolNames.clear();
  }

  agent.permissionSent = false;
  cancelPermissionTimer(agentId, permissionTimers);
  agents.broadcast({ type: 'agentToolsClear', id: agentId });
  // Re-send background agent tools so webview re-creates their sub-agents.
  // toolName + runInBackground are REQUIRED: without them the webview can't
  // recognize the re-sent tool as a subagent spawn and never recreates the
  // Subtask sub-character. Skip tools whose spawn became its own character
  // (named background teammate) -- re-sending would spawn a ghost alongside it.
  for (const toolId of agent.backgroundSpawns.keys()) {
    if (hasPromotedBackgroundAgent(agentId, toolId, agents)) continue;
    const status = agent.activeToolStatuses.get(toolId);
    if (status) {
      agents.broadcast({
        type: 'agentToolStart',
        id: agentId,
        toolId,
        status,
        toolName: agent.activeToolNames.get(toolId),
        runInBackground: true,
        isTeammateSpawn: agent.teammateSpawnToolIds?.has(toolId) || undefined,
      });
    }
  }
  if (turn === 'starts') {
    agents.setAgentStatus(agentId, { active: true });
  } else if (agent.turnStatus === 'active' || agent.awaitingAnswer) {
    // Active, or waiting on an answer (mid-turn too): the turn ends here.
    agents.setAgentStatus(agentId, { active: false, awaitingInput: false });
  }
}

export function cancelWaitingTimer(
  agentId: number,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const timer = waitingTimers.get(agentId);
  if (timer) {
    clearTimeout(timer);
    waitingTimers.delete(agentId);
  }
}

export function startWaitingTimer(
  agentId: number,
  delayMs: number,
  agents: AgentStateStore,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  cancelWaitingTimer(agentId, waitingTimers);
  const timer = setTimeout(() => {
    waitingTimers.delete(agentId);
    // Heuristic text-idle timer: the turn ended without a clear idle signal,
    // so this is "Done", not "Waiting for input".
    agents.setAgentStatus(agentId, { active: false, awaitingInput: false });
  }, delayMs);
  waitingTimers.set(agentId, timer);
}

export function cancelPermissionTimer(
  agentId: number,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const timer = permissionTimers.get(agentId);
  if (timer) {
    clearTimeout(timer);
    permissionTimers.delete(agentId);
  }
}

export function startPermissionTimer(
  agentId: number,
  agents: AgentStateStore,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
  permissionExemptTools: ReadonlySet<string>,
): void {
  cancelPermissionTimer(agentId, permissionTimers);
  const timer = setTimeout(() => {
    permissionTimers.delete(agentId);
    const agent = agents.get(agentId);
    if (!agent) return;

    // Only flag if there are still active non-exempt tools (parent or sub-agent)
    let hasNonExempt = false;
    for (const toolId of agent.activeToolIds) {
      const toolName = agent.activeToolNames.get(toolId);
      if (!permissionExemptTools.has(toolName || '')) {
        hasNonExempt = true;
        break;
      }
    }

    // Check sub-agent tools for non-exempt tools
    const stuckSubagentParentToolIds: string[] = [];
    for (const [parentToolId, subToolNames] of agent.activeSubagentToolNames) {
      for (const [, toolName] of subToolNames) {
        if (!permissionExemptTools.has(toolName)) {
          stuckSubagentParentToolIds.push(parentToolId);
          hasNonExempt = true;
          break;
        }
      }
    }

    if (hasNonExempt) {
      agent.permissionSent = true;
      console.log(`[Pixel Agents] Timer: Agent ${agentId} - possible permission wait detected`);
      agents.broadcast({
        type: 'agentToolPermission',
        id: agentId,
      });
      // Also notify stuck sub-agents
      for (const parentToolId of stuckSubagentParentToolIds) {
        agents.broadcast({
          type: 'subagentToolPermission',
          id: agentId,
          parentToolId,
        });
      }
    }
  }, PERMISSION_TIMER_DELAY_MS);
  permissionTimers.set(agentId, timer);
}
