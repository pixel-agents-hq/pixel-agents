const debug = process.env.PIXEL_AGENTS_DEBUG !== '0';

import type { HookProvider, SessionWhereabouts } from '../../core/src/provider.js';
import type { AgentStateStore } from './agentStateStore.js';
import { launchSpawn, readCompletionNotices } from './backgroundSpawns.js';
import { TEXT_IDLE_DELAY_MS, TOOL_DONE_DELAY_MS } from './constants.js';
import { updateContextUsage } from './contextUsage.js';
import { showSessionMessage } from './messageShow.js';
import { hasInlineTeammates, hasPromotedBackgroundAgent } from './teamUtils.js';
import {
  cancelPermissionTimer,
  cancelWaitingTimer,
  clearAgentActivity,
  startPermissionTimer,
  startWaitingTimer,
} from './timerManager.js';
import type { AgentState } from './types.js';

/** Empty set used as safe fallback when no HookProvider is registered. */
const EMPTY_EXEMPT_TOOLS: ReadonlySet<string> = new Set();

/** Hook provider: supplies formatToolStatus + team.extractTeamMetadataFromRecord.
 *  Registered once at startup via setHookProvider(). Functions below assume it's set. */
let hookProvider: HookProvider | null = null;

/** Permission-exempt tools come from the active provider. Fail-open if unset. */
function exemptTools(): ReadonlySet<string> {
  return hookProvider?.permissionExemptTools ?? EMPTY_EXEMPT_TOOLS;
}

/** Whether the given tool name spawns a sub-agent according to the active provider. */
function isSubagentTool(toolName: string | null | undefined): boolean {
  if (!toolName || !hookProvider) return false;
  return hookProvider.subagentToolNames.has(toolName);
}

/** Register the HookProvider that owns CLI-specific formatting and team metadata extraction. */
export function setHookProvider(provider: HookProvider): void {
  hookProvider = provider;
}

/** The registered provider, for modules that need it outside line parsing
 *  (fileWatcher seeds context gauges before any line has been read). */
export function getHookProvider(): HookProvider | null {
  return hookProvider;
}

/** Called when a lead's tool_result reports an async agent launch. The host
 *  reacts by scanning the lead's subagents/ sidecars and classifying each
 *  spawn by its sidecar name: named -> teammate character, unnamed -> shadow-
 *  watched sub-agent (fileWatcher.scanForBackgroundAgentFiles). */
let backgroundAgentDetectedCallback: ((leadAgentId: number) => void) | null = null;

export function setBackgroundAgentDetectedCallback(cb: (leadAgentId: number) => void): void {
  backgroundAgentDetectedCallback = cb;
}

/** Called when a queue-operation record marks a background agent finished.
 *  The host removes the teammate character or stops the shadow watch. */
let backgroundAgentCompletedCallback: ((leadAgentId: number, toolUseId: string) => void) | null =
  null;

export function setBackgroundAgentCompletedCallback(
  cb: (leadAgentId: number, toolUseId: string) => void,
): void {
  backgroundAgentCompletedCallback = cb;
}

/** Notify the host that a spawn tool finished, so it can remove the spawn's
 *  teammate character or stop its shadow watch. Exported for hookEventHandler,
 *  which clears foreground tools on the Stop hook. Safe to fire for tools that
 *  never had a watch — the host's lookups simply miss. */
export function notifyBackgroundAgentCompleted(leadAgentId: number, toolUseId: string): void {
  backgroundAgentCompletedCallback?.(leadAgentId, toolUseId);
}

/** A lead's background spawn is over (its completion notice, or a pause that
 *  never resumed): drop it from the lead, clear its sub-character, and let the
 *  host remove its teammate character or stop its shadow watch. */
export function endBackgroundSpawn(
  agentId: number,
  agent: AgentState,
  agents: AgentStateStore,
  toolId: string,
): void {
  console.log(`[Pixel Agents] Agent ${agentId} background agent done: ${toolId}`);
  agent.backgroundSpawns.delete(toolId);
  agent.activeSubagentToolIds.delete(toolId);
  agent.activeSubagentToolNames.delete(toolId);
  agents.broadcast({ type: 'subagentClear', id: agentId, parentToolId: toolId });
  agent.activeToolIds.delete(toolId);
  agent.activeToolStatuses.delete(toolId);
  agent.activeToolNames.delete(toolId);
  backgroundAgentCompletedCallback?.(agentId, toolId);
  if (!agent.hookDelivered) {
    setTimeout(() => {
      agents.broadcast({ type: 'agentToolDone', id: agentId, toolId });
    }, TOOL_DONE_DELAY_MS);
  }
}

/** Called when a lead's spawn result names a DIFFERENT team than the one it is
 *  latched to. Every CLI run of a session mints a fresh implicit team, so a
 *  resumed lead that spawns again belongs to the new team; the host removes
 *  the defunct team's teammate characters. */
let teamSwitchCallback: ((leadAgentId: number, previousTeamName: string) => void) | null = null;

export function setTeamSwitchCallback(
  cb: (leadAgentId: number, previousTeamName: string) => void,
): void {
  teamSwitchCallback = cb;
}

/** Called when a transcript record says its session moved (EnterWorktree /
 *  ExitWorktree): the host follows the agent (agentMoves.ts). Like the other
 *  callbacks here it may fire with a shadow store's id (subagentWatch.ts),
 *  which misses the main store and changes nothing. */
let sessionMovedCallback: ((agentId: number, where: SessionWhereabouts) => void) | null = null;

/** Told every record read off an agent's transcript (autoResume.ts). */
let transcriptRecordCallback: ((agentId: number, record: unknown) => void) | null = null;

export function setTranscriptRecordCallback(cb: typeof transcriptRecordCallback): void {
  transcriptRecordCallback = cb;
}

export function setSessionMovedCallback(cb: typeof sessionMovedCallback): void {
  sessionMovedCallback = cb;
}

/** Format a tool status line. Delegates to the active HookProvider's formatToolStatus.
 *  Invariant: a provider is registered before any transcript lines are parsed. */
export function formatToolStatus(toolName: string, input: Record<string, unknown>): string {
  return hookProvider?.formatToolStatus(toolName, input) ?? `Using ${toolName}`;
}

/** The marker the CLI writes into the transcript when the user stops a turn (Esc). */
const INTERRUPT_MARKER = '[Request interrupted by user';
/** Its variant for a stopped tool call. */
const TOOL_INTERRUPT_MARKER = '[Request interrupted by user for tool use]';
/** How the records of a command the CLI runs itself (/model, /compact) begin:
 *  the caveat before it and its output, then the command, which names itself
 *  first where a command sent to the model (a skill) leads with its message. */
const LOCAL_COMMAND_PREFIXES = ['<local-command-', '<command-name>'];

/** What a user record holding text, not tool results, says of the agent's turn. */
type UserTextMeaning = 'prompt' | 'interrupt' | 'toolInterrupt' | 'none';

/**
 * Reads a user record's text. Most are prompts and start a turn. The rest were
 * all read as prompts once, which marked the agent active with no turn to end it:
 *
 * - **Transcript-only** records, written for the transcript's reader with no
 *   turn asked of the model: the summary a compaction leaves, and a background
 *   task's notice recorded without waking the agent (a task found dead after a
 *   crash, or one folded into the turn already running, whose tools the old
 *   reading cleared).
 * - **Local commands**: what the CLI runs itself (/model, /compact) is recorded
 *   with its output and never sent as a prompt. (A `!` shell line is: the
 *   model answers its output.)
 * - **Interrupts**: the user's Esc ends the turn, and no hook or turn-end
 *   record says so; this marker is the only sign.
 *
 * Text the user typed is a prompt whatever it looks like.
 */
function userTextMeaning(
  record: {
    isCompactSummary?: unknown;
    isVisibleInTranscriptOnly?: unknown;
    queueTranscriptOnly?: unknown;
    origin?: { kind?: unknown } | null;
  },
  text: string,
): UserTextMeaning {
  if (
    record.isCompactSummary === true ||
    record.isVisibleInTranscriptOnly === true ||
    record.queueTranscriptOnly === true
  ) {
    return 'none';
  }
  if (record.origin?.kind === 'human') return 'prompt';
  const start = text.trimStart();
  if (start.startsWith(TOOL_INTERRUPT_MARKER)) return 'toolInterrupt';
  if (start.startsWith(INTERRUPT_MARKER)) return 'interrupt';
  if (LOCAL_COMMAND_PREFIXES.some((prefix) => start.startsWith(prefix))) return 'none';
  return 'prompt';
}

function readUserText(
  agentId: number,
  agent: AgentState,
  agents: AgentStateStore,
  record: Parameters<typeof userTextMeaning>[0],
  text: string,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const meaning = userTextMeaning(record, text);
  if (meaning === 'none') return;
  if (meaning === 'prompt') {
    // New user text prompt — new turn starting
    cancelWaitingTimer(agentId, waitingTimers);
    clearAgentActivity(agent, agentId, agents, permissionTimers);
    agent.hadToolsInTurn = false;
    agent.promptUnanswered = true;
    return;
  }
  // A tool call stopped to hand the agent a prompt queued behind it: the
  // prompt is recorded first, and its turn is the one running now.
  if (meaning === 'toolInterrupt' && agent.promptUnanswered) return;
  // An agent already at rest has no turn to end (and no second chime to play).
  // An open question is mid-turn: an interrupt ends it.
  if (agent.turnStatus !== 'active' && !agent.awaitingAnswer) return;
  cancelWaitingTimer(agentId, waitingTimers);
  cancelPermissionTimer(agentId, permissionTimers);
  endTurn(agentId, agent, agents, 'interrupted');
}

/** Re-sends the agent's background spawns after an `agentToolsClear`, so the
 *  office keeps their sub-agents. toolName + runInBackground are REQUIRED:
 *  without them the webview can't recognize the re-sent tool as a subagent
 *  spawn and never recreates the Subtask sub-character. Tools whose agent was
 *  promoted to its own character are skipped -- re-sending would spawn a ghost
 *  Subtask alongside it. */
function resendBackgroundTools(agentId: number, agent: AgentState, agents: AgentStateStore): void {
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
}

/**
 * Ends the agent's turn: stale foreground tool state dropped, background
 * agents kept. `completed` is the CLI's own turn-end record: where hooks flow
 * the Stop hook already told the offices, so only the state is cleaned up, as
 * a safety net. `interrupted` is the user's Esc, which no hook reports: it is
 * always told, tools cleared even where the server holds none (a hook's tool
 * lives in the offices under an id of its own).
 */
function endTurn(
  agentId: number,
  agent: AgentState,
  agents: AgentStateStore,
  how: 'completed' | 'interrupted',
): void {
  const announce = how === 'interrupted' || !agent.hookDelivered;
  const hasForegroundTools = agent.activeToolIds.size > agent.backgroundSpawns.size;
  if (hasForegroundTools) {
    // Remove only non-background tool state
    for (const toolId of agent.activeToolIds) {
      if (agent.backgroundSpawns.has(toolId)) continue;
      agent.activeToolIds.delete(toolId);
      agent.activeToolStatuses.delete(toolId);
      const toolName = agent.activeToolNames.get(toolId);
      agent.activeToolNames.delete(toolId);
      if (isSubagentTool(toolName)) {
        agent.activeSubagentToolIds.delete(toolId);
        agent.activeSubagentToolNames.delete(toolId);
        // A foreground spawn dropped at turn end without a tool_result:
        // stop its shadow watch too, or it lingers until sessionEnd.
        backgroundAgentCompletedCallback?.(agentId, toolId);
      }
    }
    if (announce) {
      agents.broadcast({ type: 'agentToolsClear', id: agentId });
    }
    resendBackgroundTools(agentId, agent, agents);
  } else if (agent.activeToolIds.size > 0 && agent.backgroundSpawns.size === 0) {
    agent.activeToolIds.clear();
    agent.activeToolStatuses.clear();
    agent.activeToolNames.clear();
    agent.activeSubagentToolIds.clear();
    agent.activeSubagentToolNames.clear();
    if (announce) {
      agents.broadcast({ type: 'agentToolsClear', id: agentId });
    }
  } else if (how === 'interrupted') {
    agents.broadcast({ type: 'agentToolsClear', id: agentId });
    resendBackgroundTools(agentId, agent, agents);
  }

  agent.isWaiting = true;
  agent.turnActive = false;
  agent.permissionSent = false;
  agent.hadToolsInTurn = false;
  if (how === 'interrupted') agent.currentHookToolId = undefined;
  // `completed`: skip the status where hooks already told it. The turn is
  // over either way, so this is "Done".
  if (announce) {
    agents.setAgentStatus(agentId, { active: false, awaitingInput: false });
  }
}

export function processTranscriptLine(
  agentId: number,
  line: string,
  agents: AgentStateStore,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const agent = agents.get(agentId);
  if (!agent) return;
  agent.lastDataAt = Date.now();
  agent.linesProcessed++;
  try {
    const record = JSON.parse(line);
    // Background agents' completion notices, as the provider reads them.
    const spawnNotices = hookProvider?.team?.readSpawnNotices?.(record) ?? null;

    // -- Agent Teams: extract team metadata via the active provider --
    // The provider reads its CLI's own field names (Claude: record.teamName + record.agentName).
    // Other CLIs would implement this differently or not at all.
    const teamMeta = hookProvider?.team?.extractTeamMetadataFromRecord(record);
    if (teamMeta?.teamName && teamMeta.teamName !== agent.teamName) {
      agent.teamName = teamMeta.teamName;
      agent.teamNameFromTags = true;
      agent.agentName = teamMeta.agentName;
      agent.isTeamLead = undefined;
      agent.leadAgentId = undefined;
      if (debug) {
        console.log(
          `[Pixel Agents] Agent ${agentId} team metadata: team=${agent.teamName}, role=${agent.agentName ?? 'lead'}`,
        );
      }
      // Link teammates to leads within the same team
      linkTeammates(agentId, agent, agents);

      agents.broadcast({
        type: 'agentTeamInfo',
        id: agentId,
        teamName: agent.teamName,
        agentName: agent.agentName,
        isTeamLead: agent.isTeamLead,
        leadAgentId: agent.leadAgentId,
      });
    }

    // -- A session that moved (heuristic mode: with hooks flowing, every
    // hook names the session's folder at once and leads; the records, read
    // later, are history — replaying an old one would move the agent back
    // where a later hook already moved it from) --
    transcriptRecordCallback?.(agentId, record);

    const moved = hookProvider?.sessionMoveFromRecord?.(record);
    if (moved && !agent.hookDelivered) sessionMovedCallback?.(agentId, moved);

    // -- Context window usage (drives every agent's context gauge) --
    updateContextUsage(agentId, agent, agents, record, hookProvider);

    // Resilient content extraction: support both record.message.content and record.content
    // Claude Code may change the JSONL structure across versions
    const assistantContent = record.message?.content ?? record.content;
    if (record.type === 'assistant') agent.promptUnanswered = false;

    if (record.type === 'assistant' && Array.isArray(assistantContent)) {
      const blocks = assistantContent as Array<{
        type: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
      const hasToolUse = blocks.some((b) => b.type === 'tool_use');

      if (hasToolUse) {
        cancelWaitingTimer(agentId, waitingTimers);
        agent.hadToolsInTurn = true;
        agents.setAgentStatus(agentId, { active: true });
        let hasNonExemptTool = false;
        for (const block of blocks) {
          if (block.type === 'tool_use' && block.id) {
            const toolName = block.name || '';
            const status = formatToolStatus(toolName, block.input || {});
            console.log(
              `[Pixel Agents] JSONL: Agent ${agentId} - tool start: ${block.id} ${status}`,
            );
            agent.activeToolIds.add(block.id);
            agent.activeToolStatuses.set(block.id, status);
            agent.activeToolNames.set(block.id, toolName);
            if (!exemptTools().has(toolName)) {
              hasNonExemptTool = true;
            }
            // A message to another session, by the CLI's own messaging: shown in
            // the office. Not a sidechain record in a file that has spoken on its
            // main chain: that is a sub-agent of this one (the context gauge's latch).
            if (!(record.isSidechain === true && agent.sawMainChainUsage)) {
              showSessionMessage(agents, hookProvider, agentId, toolName, block.input ?? {});
            }
            // Detect tmux vs inline team mode from the team provider's spawn predicate.
            if (
              agent.teamName &&
              hookProvider?.team?.isTeammateSpawnCall(toolName, block.input ?? {}) &&
              !agent.teamUsesTmux
            ) {
              agent.teamUsesTmux = true;
              agents.broadcast({
                type: 'agentTeamInfo',
                id: agentId,
                teamName: agent.teamName,
                agentName: agent.agentName,
                isTeamLead: agent.isTeamLead,
                leadAgentId: agent.leadAgentId,
                teamUsesTmux: true,
              });
              for (const [id, teammate] of agents) {
                if (id === agentId || teammate.leadAgentId !== agentId) continue;
                teammate.teamUsesTmux = true;
                agents.broadcast({
                  type: 'agentTeamInfo',
                  id,
                  teamName: teammate.teamName,
                  agentName: teammate.agentName,
                  isTeamLead: teammate.isTeamLead,
                  leadAgentId: teammate.leadAgentId,
                  teamUsesTmux: true,
                });
              }
            }
            // Skip webview message when hooks handle tool visuals (PreToolUse sent it instantly).
            // EXCEPTION: subagent-spawn tools (Task/Agent) ALWAYS use JSONL so the sub-agent
            // character is created with the REAL tool id. SubagentStop and subagentClear use
            // the real id -- a synthetic-id sub-agent from PreToolUse could never be matched.
            // EXCEPTION: inline teammates need JSONL tool events even in hooks mode so their
            // tool activity is displayed correctly.
            const isSubagentSpawn = isSubagentTool(toolName);
            // A spawn call carrying a `name` is a Teammate-to-be: flag it so
            // the webview never creates a Subtask ghost that the teammate
            // character replaces seconds later. One explicitly run in the
            // foreground is in-turn work whatever its name: a Sub-agent.
            const isTeammateSpawn =
              isSubagentSpawn &&
              (hookProvider?.team?.namesTeammate?.(toolName, block.input ?? {}) ?? false);
            if (isTeammateSpawn) {
              (agent.teammateSpawnToolIds ??= new Set()).add(block.id);
            }
            const useJsonlToolEvents = agent.hookDelivered && hasInlineTeammates(agentId, agents);
            if (!agent.hookDelivered || useJsonlToolEvents || isSubagentSpawn) {
              const runInBackground = isSubagentSpawn && block.input?.run_in_background === true;
              agents.broadcast({
                type: 'agentToolStart',
                id: agentId,
                toolId: block.id,
                status,
                toolName,
                permissionActive: agent.permissionSent,
                runInBackground,
                isTeammateSpawn: isTeammateSpawn || undefined,
              });
            }
          }
        }
        // Skip heuristic timer when hooks are active OR for teammates.
        // Teammate tools (WebFetch, WebSearch) are naturally slow; the heuristic
        // produces false positives. Permission on teammates comes from the lead's
        // routed Notification(permission_prompt) hook — slower but accurate.
        if (hasNonExemptTool && !agent.hookDelivered && !agent.leadAgentId) {
          startPermissionTimer(agentId, agents, permissionTimers, exemptTools());
        }
      } else if (blocks.some((b) => b.type === 'text') && !agent.hadToolsInTurn) {
        // Text-only response in a turn that hasn't used any tools.
        // turn_duration handles tool-using turns reliably but is never
        // emitted for text-only turns, so we use a silence-based timer:
        // if no new JSONL data arrives within TEXT_IDLE_DELAY_MS, mark as waiting.
        // Skip when hooks are active — Stop hook handles this exactly.
        if (!agent.hookDelivered) {
          startWaitingTimer(agentId, TEXT_IDLE_DELAY_MS, agents, waitingTimers);
        }
      }
    } else if (record.type === 'assistant' && typeof assistantContent === 'string') {
      // Text-only assistant response (content is a string, not an array)
      if (!agent.hadToolsInTurn && !agent.hookDelivered) {
        startWaitingTimer(agentId, TEXT_IDLE_DELAY_MS, agents, waitingTimers);
      }
    } else if (record.type === 'assistant' && assistantContent === undefined) {
      // Assistant record with no recognizable content structure
      console.warn(
        `[Pixel Agents] Agent ${agentId}: assistant record has no content. Keys: ${Object.keys(record).join(', ')}`,
      );
    } else if (record.type === 'progress') {
      processProgressRecord(agentId, record, agents, waitingTimers, permissionTimers);
    } else if (record.type === 'user') {
      const content = record.message?.content ?? record.content;
      if (Array.isArray(content)) {
        const blocks = content as Array<{ type: string; tool_use_id?: string; content?: unknown }>;
        const hasToolResult = blocks.some((b) => b.type === 'tool_result');
        if (hasToolResult) {
          for (const block of blocks) {
            if (block.type === 'tool_result' && block.tool_use_id) {
              const completedToolId = block.tool_use_id;
              const completedToolName = agent.activeToolNames.get(completedToolId);

              // Teammate spawn result (newer harnesses: every Agent spawn is a
              // background teammate of an implicit team; the lead's own records
              // carry no team tags, so this result line is the only lead-side
              // signal). Marks the agent as lead so teammate discovery engages,
              // then falls through to normal tool-done handling -- the teammate
              // character replaces the transient Subtask one.
              const teammateSpawn = completedToolName
                ? hookProvider?.team?.extractTeammateSpawnFromToolResult?.(
                    completedToolName,
                    block.content,
                  )
                : null;
              if (
                teammateSpawn &&
                !agent.teamNameFromTags &&
                !agent.leadAgentId &&
                agent.teamName !== teammateSpawn.teamName
              ) {
                // Last-wins for tag-less LEADS: a resumed session's transcript
                // carries spawn results from several team generations (each CLI
                // run mints a fresh session-<8hex> team). Re-latch to the
                // newest team and drop the defunct team's teammates. Tag-
                // derived identity (tmux/inline, teammate sessions) stays.
                //
                // `!agent.leadAgentId` keeps a TEAMMATE that spawns its own
                // named Agent from re-latching itself out of its team: it would
                // flip to the nested team, set isTeamLead, and linkTeammates
                // would then detach it from its real lead (phantom LEAD, broken
                // click-to-focus). An agent that already has a lead is never a
                // re-latch candidate, whatever its teamNameFromTags says.
                if (agent.teamName) {
                  teamSwitchCallback?.(agentId, agent.teamName);
                }
                agent.teamName = teammateSpawn.teamName;
                agent.isTeamLead = true;
                if (debug) {
                  console.log(
                    `[Pixel Agents] Agent ${agentId} spawned teammate "${teammateSpawn.teammateName}" -> lead of team ${teammateSpawn.teamName}`,
                  );
                }
                linkTeammates(agentId, agent, agents);
                agents.broadcast({
                  type: 'agentTeamInfo',
                  id: agentId,
                  teamName: agent.teamName,
                  agentName: agent.agentName,
                  isTeamLead: agent.isTeamLead,
                  leadAgentId: agent.leadAgentId,
                });
              }

              // A background agent left running by this tool: an async
              // spawn's launch, or a stopped agent revived by a message (it
              // then runs under, and completes by, the message's tool id).
              // Keep the tool alive until the completion queue-operation.
              // A result naming an agent that is already live starts nothing.
              const launch =
                completedToolName && !teammateSpawn
                  ? hookProvider?.team?.extractBackgroundAgentFromToolResult?.(
                      completedToolName,
                      block.content,
                    )
                  : null;
              if (launch && launchSpawn(agent.backgroundSpawns, completedToolId, launch.taskId)) {
                console.log(
                  `[Pixel Agents] Agent ${agentId} background agent launched: ${completedToolId}${launch.taskId ? ` (${launch.taskId})` : ''}`,
                );
                // Current harnesses OMIT run_in_background from the tool_use
                // input, so the spawn's original agentToolStart went out
                // unflagged. Re-broadcast it flagged now that the result
                // proves it's background: the webview marks the Subtask as
                // background-parented BEFORE the first turn-end clear, or the
                // sub-character gets removed and recreated at a new tile.
                const spawnStatus = agent.activeToolStatuses.get(completedToolId);
                if (spawnStatus) {
                  agents.broadcast({
                    type: 'agentToolStart',
                    id: agentId,
                    toolId: completedToolId,
                    status: spawnStatus,
                    toolName: completedToolName,
                    runInBackground: true,
                    isTeammateSpawn: agent.teammateSpawnToolIds?.has(completedToolId) || undefined,
                  });
                }
                // Classify the spawn right away (sidecar may lag; the periodic
                // teammate scan retries until it lands).
                backgroundAgentDetectedCallback?.(agentId);
                continue; // don't mark as done yet
              }

              console.log(
                `[Pixel Agents] JSONL: Agent ${agentId} - tool done: ${block.tool_use_id}`,
              );
              // If the completed tool spawned a subagent, clear its subagent tools
              if (isSubagentTool(completedToolName)) {
                agent.activeSubagentToolIds.delete(completedToolId);
                agent.activeSubagentToolNames.delete(completedToolId);
                agents.broadcast({
                  type: 'subagentClear',
                  id: agentId,
                  parentToolId: completedToolId,
                });
                // Stop the shadow watch on a foreground spawn's transcript.
                backgroundAgentCompletedCallback?.(agentId, completedToolId);
              }
              agent.activeToolIds.delete(completedToolId);
              agent.activeToolStatuses.delete(completedToolId);
              agent.activeToolNames.delete(completedToolId);
              // Always announced, hooks flowing or not. Hooks announce a tool
              // under an id of their own, but an office that connected while
              // the tool ran was replayed it under THIS id (the only one the
              // server keeps, `resendAgentActivity`) and hears of its end
              // only here: skipped, the tool stayed live there for the rest
              // of the turn, and amber where it was a permission wait. An
              // office that never held this id ignores the message.
              const toolId = completedToolId;
              setTimeout(() => {
                agents.broadcast({
                  type: 'agentToolDone',
                  id: agentId,
                  toolId,
                });
              }, TOOL_DONE_DELAY_MS);
            }
          }
          // All tools completed — allow text-idle timer as fallback
          // for turn-end detection when turn_duration is not emitted
          if (agent.activeToolIds.size === 0) {
            agent.hadToolsInTurn = false;
          }
        } else {
          const text = (content as Array<{ type?: unknown; text?: unknown }>)
            .map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text : ''))
            .join('');
          readUserText(agentId, agent, agents, record, text, waitingTimers, permissionTimers);
        }
      } else if (typeof content === 'string' && content.trim()) {
        readUserText(agentId, agent, agents, record, content, waitingTimers, permissionTimers);
      }
    } else if (spawnNotices) {
      // Background agents finished. A notice names them by spawn tool id, by
      // agent (task) id, or both; a crash notice lists several task ids at
      // once (they died with the process). An interim notice (the agent waits
      // on its own background work) only pauses its spawn: the runtime ends it
      // if it never writes again (pausedSpawnFate).
      const { ended, paused } = readCompletionNotices(agent.backgroundSpawns, spawnNotices.notices);
      for (const toolId of ended) endBackgroundSpawn(agentId, agent, agents, toolId);
      const pausedAt = spawnNotices.at ?? Date.now();
      for (const toolId of paused) {
        const spawn = agent.backgroundSpawns.get(toolId);
        if (spawn) spawn.pausedAt = pausedAt;
      }
    } else if (record.type === 'system' && record.subtype === 'turn_duration') {
      cancelWaitingTimer(agentId, waitingTimers);
      cancelPermissionTimer(agentId, permissionTimers);
      endTurn(agentId, agent, agents, 'completed');
    } else if (record.type && !agent.seenUnknownRecordTypes.has(record.type)) {
      // Log first occurrence of unrecognized record types to help diagnose issues
      // where Claude Code changes JSONL format. Known types we intentionally skip:
      // file-history-snapshot, queue-operation (non-enqueue), etc.
      const knownSkippableTypes = new Set(['file-history-snapshot', 'system', 'queue-operation']);
      // A move record the provider read above is known, not skipped.
      if (!knownSkippableTypes.has(record.type) && !moved) {
        agent.seenUnknownRecordTypes.add(record.type);
        if (debug) {
          console.log(
            `[Pixel Agents] JSONL: Agent ${agentId} - unrecognized record type '${record.type}'. ` +
              `Keys: ${Object.keys(record).join(', ')}`,
          );
        }
      }
    }
  } catch {
    // Ignore malformed lines
  }
}

function processProgressRecord(
  agentId: number,
  record: Record<string, unknown>,
  agents: AgentStateStore,
  _waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const agent = agents.get(agentId);
  if (!agent) return;

  const parentToolId = record.parentToolUseID as string | undefined;
  if (!parentToolId) return;

  const data = record.data as Record<string, unknown> | undefined;
  if (!data) return;

  // bash_progress / mcp_progress: tool is actively executing, not stuck on permission.
  // Restart the permission timer to give the running tool another window.
  // Skip when hooks are active — Notification hook handles permission detection exactly.
  const dataType = data.type as string | undefined;
  if (dataType === 'bash_progress' || dataType === 'mcp_progress') {
    if (agent.activeToolIds.has(parentToolId) && !agent.hookDelivered && !agent.leadAgentId) {
      startPermissionTimer(agentId, agents, permissionTimers, exemptTools());
    }
    return;
  }

  // Verify parent is an active subagent-spawning tool (agent_progress handling)
  const parentToolName = agent.activeToolNames.get(parentToolId);
  if (!isSubagentTool(parentToolName)) return;

  const msg = data.message as Record<string, unknown> | undefined;
  if (!msg) return;

  const msgType = msg.type as string;
  const innerMsg = msg.message as Record<string, unknown> | undefined;
  const content = innerMsg?.content;
  if (!Array.isArray(content)) return;

  if (msgType === 'assistant') {
    let hasNonExemptSubTool = false;
    for (const block of content) {
      if (block.type === 'tool_use' && block.id) {
        const toolName = block.name || '';
        const status = formatToolStatus(toolName, block.input || {});
        console.log(
          `[Pixel Agents] Agent ${agentId} subagent tool start: ${block.id} ${status} (parent: ${parentToolId})`,
        );

        // Track sub-tool IDs
        let subTools = agent.activeSubagentToolIds.get(parentToolId);
        if (!subTools) {
          subTools = new Set();
          agent.activeSubagentToolIds.set(parentToolId, subTools);
        }
        subTools.add(block.id);

        // Track sub-tool names (for permission checking)
        let subNames = agent.activeSubagentToolNames.get(parentToolId);
        if (!subNames) {
          subNames = new Map();
          agent.activeSubagentToolNames.set(parentToolId, subNames);
        }
        subNames.set(block.id, toolName);

        if (!exemptTools().has(toolName)) {
          hasNonExemptSubTool = true;
        }

        agents.broadcast({
          type: 'subagentToolStart',
          id: agentId,
          parentToolId,
          toolId: block.id,
          status,
        });
      }
    }
    if (hasNonExemptSubTool && !agent.hookDelivered) {
      startPermissionTimer(agentId, agents, permissionTimers, exemptTools());
    }
  } else if (msgType === 'user') {
    for (const block of content) {
      if (block.type === 'tool_result' && block.tool_use_id) {
        console.log(
          `[Pixel Agents] Agent ${agentId} subagent tool done: ${block.tool_use_id} (parent: ${parentToolId})`,
        );

        // Remove from tracking
        const subTools = agent.activeSubagentToolIds.get(parentToolId);
        if (subTools) {
          subTools.delete(block.tool_use_id);
        }
        const subNames = agent.activeSubagentToolNames.get(parentToolId);
        if (subNames) {
          subNames.delete(block.tool_use_id);
        }

        const toolId = block.tool_use_id;
        setTimeout(() => {
          agents.broadcast({
            type: 'subagentToolDone',
            id: agentId,
            parentToolId,
            toolId,
          });
        }, 300);
      }
    }
    // If there are still active non-exempt sub-agent tools, restart the permission timer
    // (handles the case where one sub-agent completes but another is still stuck)
    let stillHasNonExempt = false;
    for (const [, subNames] of agent.activeSubagentToolNames) {
      for (const [, toolName] of subNames) {
        if (!exemptTools().has(toolName)) {
          stillHasNonExempt = true;
          break;
        }
      }
      if (stillHasNonExempt) break;
    }
    if (stillHasNonExempt && !agent.hookDelivered) {
      startPermissionTimer(agentId, agents, permissionTimers, exemptTools());
    }
  }
}

/**
 * Link teammates within the same team.
 * The lead is the agent with no agentName (or one already marked isTeamLead).
 * Teammates get leadAgentId pointing to the lead. If only named teammates are
 * tracked, linking waits until the lead is detected.
 */
function linkTeammates(_agentId: number, agent: AgentState, agents: AgentStateStore): void {
  const teamName = agent.teamName;
  if (!teamName) return;

  // Find all agents in this team
  const teamAgents: AgentState[] = [];
  for (const a of agents.values()) {
    if (a.teamName === teamName) {
      teamAgents.push(a);
    }
  }

  // Determine lead: always prefer the agent WITHOUT agentName (the real lead has agentName=null).
  // This handles the case where a teammate is detected first and temporarily marked as lead,
  // then the real lead joins later.
  let lead: AgentState | undefined;
  for (const a of teamAgents) {
    if (!a.agentName) {
      lead = a;
      break;
    }
  }
  if (!lead) {
    // No agent without agentName -- an already-marked lead may carry one
    for (const a of teamAgents) {
      if (a.isTeamLead) {
        lead = a;
        break;
      }
    }
  }
  if (!lead) {
    // Every tracked member carries an agentName: they are all teammates and
    // the real lead's session isn't tracked (yet). Don't badge a teammate as
    // LEAD -- this re-runs and links properly once the lead is detected.
    return;
  }

  // Update all team members: mark lead, clear stale lead flags, link teammates
  for (const a of teamAgents) {
    if (a.id === lead.id) {
      a.isTeamLead = true;
      a.leadAgentId = undefined;
    } else {
      a.isTeamLead = false;
      a.leadAgentId = lead.id;
    }
  }
}
