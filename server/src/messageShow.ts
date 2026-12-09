/**
 * Message shows: what the offices are told when one agent messages others,
 * whichever way it went — the Pixel Office MCP's send_message (typed into the
 * recipients' terminals), or the CLI's own session messaging (Claude's
 * SendMessage), read off the sender's transcript as it calls the tool.
 *
 * Each open office walks the sender's character to the recipients and shows
 * the words in a dialog at its foot. Fire and forget, and of the moment:
 * nothing is kept for an office that opens later.
 */

import type { HookProvider } from '../../core/src/provider.js';
import type { AgentStateStore } from './agentStateStore.js';
import { MESSAGE_GIST_MAX_LENGTH, MESSAGE_SHOW_TEXT_MAX_LENGTH } from './constants.js';
import type { MessageShow } from './mcp/officeOperations.js';
import type { AgentState } from './types.js';

/** The tag a Message's text arrives with (mcp/agentLabel.ts messageTag), which
 *  a sender handed a route starts its own text with: the dialog names the
 *  sender already. */
const MESSAGE_TAG = /^\[From [^\]\n]*\] /;

/** The name a Claude team gives its lead, as its Teammates address it. */
const TEAM_LEAD_ADDRESS = 'team-lead';

/** At most `max` characters, the cut marked with an ellipsis. */
function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Tell every open office about a Message (none when it reached no one). */
export function broadcastMessageShow(store: AgentStateStore, show: MessageShow): void {
  if (show.toIds.length === 0) return;
  const text = show.text?.replace(MESSAGE_TAG, '').trim();
  store.broadcast({
    type: 'agentMessageShow',
    fromId: show.fromId,
    toIds: [...show.toIds],
    gist: cut(show.gist, MESSAGE_GIST_MAX_LENGTH),
    ...(text ? { text: cut(text, MESSAGE_SHOW_TEXT_MAX_LENGTH) } : {}),
  });
}

/** Whether `agent` runs in a session of its own (not a spawn or an inline
 *  Teammate inside its lead's). */
function ownsSession(store: AgentStateStore, agent: AgentState): boolean {
  if (agent.spawnToolUseId) return false;
  if (agent.leadAgentId === undefined) return true;
  return store.get(agent.leadAgentId)?.sessionId !== agent.sessionId;
}

/** Whether `a` and `b` are of one team: lead and Teammate, or Teammates of one lead or team. */
function sameTeam(a: AgentState, b: AgentState): boolean {
  if (a.leadAgentId === b.id || b.leadAgentId === a.id) return true;
  if (a.leadAgentId !== undefined && a.leadAgentId === b.leadAgentId) return true;
  return a.teamName !== undefined && a.teamName === b.teamName;
}

/**
 * The agents of the office a session message from `from` to `address`
 * reached: the session the CLI names by it, else the sender's team mates
 * called that (Claude's Teammates address each other by name, their lead as
 * `team-lead`, and everyone as `*`).
 */
export function messageRecipients(
  store: AgentStateStore,
  messaging: NonNullable<HookProvider['sessionMessaging']>,
  from: AgentState,
  address: string,
): number[] {
  const agents = [...store.values()].filter((a) => a.id !== from.id);
  let sessionId: string | null = null;
  try {
    sessionId = messaging.sessionOf(address);
  } catch {
    // The CLI's records are its own: unreadable ones reach no session.
  }
  if (sessionId !== null) {
    return agents
      .filter((a) => a.sessionId === sessionId && ownsSession(store, a))
      .map((a) => a.id);
  }
  const mates = agents.filter((a) => sameTeam(from, a));
  if (address === '*') return mates.map((a) => a.id);
  if (address === TEAM_LEAD_ADDRESS && from.leadAgentId !== undefined) {
    return mates.filter((a) => a.id === from.leadAgentId).map((a) => a.id);
  }
  return mates.filter((a) => a.agentName === address).map((a) => a.id);
}

/**
 * Show a message agent `fromId` sent with its CLI's own session messaging, if
 * this tool call is one and it reached agents of the office. Called for every
 * tool call read off an agent's own transcript.
 */
export function showSessionMessage(
  store: AgentStateStore,
  provider: Pick<HookProvider, 'sessionMessaging'> | null,
  fromId: number,
  toolName: string,
  input: Record<string, unknown>,
): void {
  const messaging = provider?.sessionMessaging;
  const from = store.get(fromId);
  if (!messaging || !from) return;
  const sent = messaging.sentMessage(toolName, input);
  if (!sent) return;
  const toIds = messageRecipients(store, messaging, from, sent.to);
  const text = sent.text.replace(MESSAGE_TAG, '').trim();
  if (text === '') return; // the tag alone: nothing was said
  const gist = sent.summary ?? text.split('\n')[0];
  broadcastMessageShow(store, { fromId, toIds, gist, text });
}
