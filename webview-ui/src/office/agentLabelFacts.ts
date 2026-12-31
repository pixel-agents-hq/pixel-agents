/**
 * What the label over a character is about: its status, activity, dot and
 * parts, read off the character and the agents' tools — the facts the label
 * rule (agentLabelView.ts) turns into what is drawn. Pure: no office state, no
 * DOM, so it is Node-tested.
 */

import type { AgentLabelStatus } from '../../../core/src/agentLabelSetting.js';
import { AGENT_ACTIVITY_TEXT } from '../constants.js';
import { type AgentLabelFacts, waitsForInput } from './agentLabelView.js';
import type { Character, ToolActivity } from './types.js';

/** A sub-agent's character as the label reads it: useExtensionMessages'
 *  SubagentCharacter, named by shape so this module stays free of the hook. */
export interface LabelSubagent {
  id: number;
  parentAgentId: number;
  parentToolId: string;
  label: string;
}

/** What `agentLabelFactsOf` reads beside the character. */
export interface AgentLabelFactsInput {
  /** The character's id (an agent's, or a sub-agent's negative one). */
  id: number;
  /** The character is selected (a selected sub-agent shows its live tool). */
  selected: boolean;
  agentTools: Record<number, ToolActivity[]>;
  subagentTools: Record<number, Record<string, ToolActivity[]>>;
  subagentCharacters: readonly LabelSubagent[];
  /** The name of the character a palette wears (the cast's), for the name part. */
  characterNameOf: (palette: number) => string | undefined;
}

/** Derive a short human-readable activity string from tools/status. The
 *  "Waiting for input" case is handled by the caller first. */
function getActivityText(
  agentId: number,
  agentTools: Record<number, ToolActivity[]>,
  isActive: boolean,
  bubbleType: 'permission' | 'waiting' | null,
): string {
  if (bubbleType === 'permission') return AGENT_ACTIVITY_TEXT.needsApproval;

  const tools = agentTools[agentId];
  if (tools && tools.length > 0) {
    // Find the latest non-done tool
    const activeTool = [...tools].reverse().find((t) => !t.done);
    if (activeTool) {
      if (activeTool.permissionWait) return AGENT_ACTIVITY_TEXT.needsApproval;
      return activeTool.status;
    }
    // All tools done but agent still active (mid-turn) — keep showing last tool status
    if (isActive) {
      const lastTool = tools[tools.length - 1];
      if (lastTool) return lastTool.status;
    }
  }

  return AGENT_ACTIVITY_TEXT.idle;
}

/** What the label over character `input.id` is about, as the label rule reads it. */
export function agentLabelFactsOf(ch: Character, input: AgentLabelFactsInput): AgentLabelFacts {
  const { id, selected, agentTools, subagentTools, subagentCharacters, characterNameOf } = input;
  const isSub = ch.isSubagent;
  const hasWaitingBubble = ch.bubbleType === 'waiting';
  const subHasPermission = isSub && ch.bubbleType === 'permission';
  let activity: string;
  if (!isSub && ch.bubbleType !== 'permission' && waitsForInput(ch)) {
    // Waiting on the user -> dedicated label, for as long as the status lasts
    // (until the next turn), not only while the bubble shows: the bubble
    // fades in seconds, and a resting label kept up for Waiting for input
    // then read "Idle". A finished turn (Stop) falls through to the idle text.
    activity = AGENT_ACTIVITY_TEXT.waitingForInput;
  } else if (isSub) {
    if (subHasPermission) {
      activity = AGENT_ACTIVITY_TEXT.needsApproval;
    } else {
      // Hover shows the subtask title; SELECTING the sub reveals its live
      // tool activity (watched sub-agents stream it via subagentToolStart).
      const sub = subagentCharacters.find((s) => s.id === id);
      const rows = sub ? subagentTools[sub.parentAgentId]?.[sub.parentToolId] : undefined;
      const activeRow = selected && rows ? [...rows].reverse().find((t) => !t.done) : undefined;
      activity = activeRow?.status ?? (sub?.label || 'Subtask');
    }
  } else {
    activity = getActivityText(id, agentTools, ch.isActive, ch.bubbleType);
  }

  const tools = agentTools[id];
  const hasPermission = subHasPermission || !!tools?.some((t) => t.permissionWait && !t.done);
  const hasActiveTools = tools?.some((t) => !t.done);
  let dot: AgentLabelFacts['dot'] = null;
  if (hasPermission || hasWaitingBubble || waitsForInput(ch)) dot = 'attention';
  else if (ch.isActive && hasActiveTools) dot = 'active';

  // The glossary's status. Waiting for input lasts until the next turn (the
  // bubble's fade doesn't end it); an agent that never took a turn is Done.
  let status: AgentLabelStatus = 'done';
  if (hasPermission || ch.bubbleType === 'permission') status = 'permissionRequest';
  else if (ch.isActive) status = 'active';
  else if (waitsForInput(ch)) status = 'waitingForInput';

  const teamRole = ch.isTeamLead ? 'LEAD' : ch.agentName || null;
  return {
    status,
    isSubagent: isSub,
    ownSeat: isSub && ch.seatId !== null,
    activity,
    dot,
    teamRole: teamRole ? { text: teamRole, lead: !!ch.isTeamLead } : null,
    directory: ch.directoryName || null,
    nickname: ch.nickname || null,
    characterName: characterNameOf(ch.palette) || null,
    branch: ch.worktree?.branch ?? null,
    // Every agent gets one — lead, teammate, adopted, headless — as soon as the
    // server reports its context (a cleared session's 0 included: a full
    // gauge). Sub-agents never do: no session of their own, nothing reported.
    gauge:
      !isSub && ch.contextReported === true
        ? { tokens: ch.contextTokens, maxTokens: ch.maxContextTokens }
        : null,
    checkmarkShowing: hasWaitingBubble && !ch.waitingAwaitingInput,
  };
}
