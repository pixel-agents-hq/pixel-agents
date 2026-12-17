import { isRecord } from '../../../../core/src/isRecord.js';
import type { AgentStateStore } from '../../agentStateStore.js';
import { applyReportedContext } from '../../contextUsage.js';
import type { AgentState } from '../../types.js';

// Never forward command lines, patch contents, output or conversation text.
function activity(call: Record<string, unknown>): [string, string] {
  switch (call.name) {
    case 'apply_patch':
      return ['Edit', 'Editing files'];
    case 'view_image':
    case 'read_file':
      return ['Read', 'Reading files'];
    case 'web_search':
    case 'web':
      return ['WebSearch', 'Searching the web'];
    case 'request_user_input':
      return ['AskUserQuestion', 'Waiting for input'];
    case 'exec_command':
    case 'shell_command':
    case 'shell':
      try {
        const args: unknown = JSON.parse(String(call.arguments));
        if (isRecord(args)) {
          const cmd = String(args.cmd ?? args.command ?? '').trim();
          if (/^(cat|ls|rg|head|tail|grep|sed|find|pwd|git (diff|status|log|show))\b/.test(cmd)) {
            return ['Read', 'Inspecting workspace'];
          }
        }
      } catch {
        // Tool arguments can be incomplete.
      }
      return ['Bash', 'Running command'];
    case 'exec':
      if (typeof call.input === 'string' && call.input.includes('apply_patch')) {
        return ['Edit', 'Editing files'];
      }
      return ['Bash', 'Running code'];
    default:
      return ['Tool', 'Using a tool'];
  }
}

export function applyCodexRecord(store: AgentStateStore, agent: AgentState, record: unknown): void {
  if (!isRecord(record) || !isRecord(record.payload)) return;
  const p = record.payload;
  const id = agent.id;
  agent.linesProcessed++;
  agent.lastDataAt = Date.now();
  if (record.type === 'event_msg') {
    switch (p.type) {
      case 'task_started':
      case 'turn_started':
      case 'user_message':
        if (!agent.turnActive) store.setAgentStatus(id, { active: true });
        break;
      case 'task_complete':
      case 'turn_complete':
      case 'turn_aborted':
      case 'error':
        agent.activeToolNames.clear();
        agent.activeToolIds.clear();
        agent.activeToolStatuses.clear();
        store.broadcast({ type: 'agentToolsClear', id });
        store.setAgentStatus(id, { active: false, awaitingInput: false });
        break;
      case 'token_count': {
        if (!isRecord(p.info) || !isRecord(p.info.last_token_usage)) break;
        const tokens = p.info.last_token_usage.total_tokens;
        const limit = p.info.model_context_window;
        if (typeof tokens === 'number' && typeof limit === 'number' && limit > 0 && tokens >= 0) {
          applyReportedContext(store, {
            sessionId: agent.sessionId,
            usedPercentage: Math.min(100, (100 * tokens) / limit),
            windowTokens: limit,
          });
        }
        break;
      }
    }
    return;
  }

  if (record.type !== 'response_item' || typeof p.call_id !== 'string') return;
  const toolId = p.call_id;
  if (p.type === 'function_call' || p.type === 'custom_tool_call') {
    if (agent.activeToolIds.has(toolId)) return;
    const [toolName, status] = activity(p);
    agent.activeToolIds.add(toolId);
    agent.activeToolNames.set(toolId, toolName);
    agent.activeToolStatuses.set(toolId, status);
    store.broadcast({ type: 'agentToolStart', id, status, toolId, toolName });
    store.setAgentStatus(
      id,
      toolName === 'AskUserQuestion' ? { active: false, awaitingInput: true } : { active: true },
    );
  } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
    if (!agent.activeToolIds.delete(toolId)) return;
    const answered = agent.activeToolNames.get(toolId) === 'AskUserQuestion';
    agent.activeToolNames.delete(toolId);
    agent.activeToolStatuses.delete(toolId);
    store.broadcast({ type: 'agentToolDone', id, toolId });
    if (answered) store.setAgentStatus(id, { active: true });
  }
}
