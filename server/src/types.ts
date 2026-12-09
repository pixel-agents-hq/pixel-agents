import type * as vscode from 'vscode';

import type { BackgroundSpawns } from './backgroundSpawns.js';
import type { AgentVisit } from './visits.js';

/** An agent's turn: running (`active`), ended (`done`), or ended on a
 *  question to its user (`waiting for input`). */
export type AgentTurnStatus = 'active' | 'done' | 'waiting for input';

/** A turn report, as the runtime's signals give it (hooks and transcript heuristics alike). */
export type AgentStatusReport = { active: true } | { active: false; awaitingInput: boolean };

export interface AgentState {
  id: number;
  sessionId: string;
  /** Terminal reference — undefined for extension panel sessions */
  terminalRef?: vscode.Terminal;
  /** Whether this agent was detected from an external source (VS Code extension panel, etc.) */
  isExternal: boolean;
  projectDir: string;
  jsonlFile: string;
  fileOffset: number;
  lineBuffer: string;
  activeToolIds: Set<string>;
  activeToolStatuses: Map<string, string>;
  activeToolNames: Map<string, string>;
  activeSubagentToolIds: Map<string, Set<string>>; // parentToolId → active sub-tool IDs
  activeSubagentToolNames: Map<string, Map<string, string>>; // parentToolId → (subToolId → toolName)
  /** Live background spawns (they stay alive past their tool_result, until
   *  the completion queue-operation), see BackgroundSpawns. */
  backgroundSpawns: BackgroundSpawns;
  /** The office was last told this agent's turn is over (agentStatus
   *  'waiting'). Kept by AgentStateStore.setAgentStatus, and by the
   *  turn_duration path even when hooks skip the report. */
  isWaiting: boolean;
  /** The office was last told this agent is active (agentStatus 'active', not
   *  yet 'waiting'), so a connecting client is told too: a turn between two
   *  tools has no live tool to say so. Unset for an agent with no turn seen.
   *  Kept beside `isWaiting`, by the same writers. */
  turnActive?: boolean;
  /** Its turn as every office was last told it (`agentStatus`): the ONE
   *  record of it, kept by AgentStateStore.setAgentStatus and nowhere else.
   *  An agent nothing has reported on yet (just launched, restored, adopted)
   *  reads 'waiting for input'. The permission bubble is `permissionSent`. */
  turnStatus: AgentTurnStatus;
  /** A reported question is open (the last `agentStatus` was Waiting for input):
   *  mid-turn, unlike the 'waiting for input' an unreported agent starts with.
   *  Kept by AgentStateStore.setAgentStatus beside `turnStatus`. */
  awaitingAnswer?: boolean;
  permissionSent: boolean;
  hadToolsInTurn: boolean;
  /** A prompt was read from the transcript and no assistant record since: the
   *  turn it started has written nothing yet (transcriptParser). */
  promptUnanswered?: boolean;
  /** Directory name — the agent's origin label (only set for multi-root workspaces) */
  directoryName?: string;
  /** The Worktree the agent runs in (a checkout of its Directory's repo on a
   *  branch of its own, server/src/worktreeCreate.ts). The agent is still an agent
   *  of its Directory: `directoryName` stays the Directory's. */
  worktree?: { name: string; path: string; branch: string };
  /** The Nickname it was launched with (Pixel Office MCP): a label shown after
   *  its Directory, never a Teammate's name (`agentName`). */
  nickname?: string;
  /** The agent that launched this one through the Pixel Office MCP, and its
   *  first message's gist: told to the offices with its `agentCreated` only.
   *  Transient, never persisted. */
  launchedBy?: { id: number; gist?: string };
  /** The folder the session was last seen running in (a hook's cwd, a
   *  transcript's relocation record); how a move is noticed. Unknown until
   *  a signal says. Transient, never persisted. */
  cwd?: string;
  /** Timestamp of last JSONL data received (ms since epoch) */
  lastDataAt: number;
  /** Total JSONL lines processed for this agent */
  linesProcessed: number;
  /** Set of record.type values we've already warned about (prevents log spam) */
  seenUnknownRecordTypes: Set<string>;
  /** Whether a hook event has been delivered for this agent (suppresses heuristic timers) */
  hookDelivered: boolean;
  /** True when agent has no transcript file (provider doesn't use JSONL). All state from hooks. */
  hooksOnly?: boolean;
  /** Provider that created this agent (defaults to 'claude') */
  providerId?: string;
  /** Set when SessionEnd(reason=clear) fires; cleared when SessionStart(source=clear) reassigns */
  pendingClear?: boolean;
  /** Hook-generated tool ID for PreToolUse/PostToolUse correlation */
  currentHookToolId?: string;
  /** Tool name from the most recent PreToolUse, used to correlate a later SubagentStart
   *  event with the parent tool that launched it. */
  currentHookToolName?: string;
  /** True if the CURRENT PreToolUse tool call is a teammate spawn (per the provider's
   *  `team.isTeammateSpawnCall`). Authoritative source for teammate vs basic-subagent
   *  routing in SubagentStart. Set in PreToolUse, NOT cleared in PostToolUse (survives
   *  the PostToolUse-before-SubagentStart race); overwritten on the next PreToolUse. */
  currentHookIsTeammateSpawn?: boolean;

  // -- Context window usage (server/src/contextUsage.ts) --
  /** Tokens in the agent's context as of its newest turn; 0 until one is seen.
   *  A snapshot, not a running total -- it falls on compaction and /clear. */
  contextTokens: number;
  /** Observational estimate of the window `contextTokens` fits in. Widens as
   *  larger contexts appear, never shrinks. */
  maxContextTokens: number;
  /** True once this transcript produced a main-chain turn, after which
   *  sidechain records belong to sub-agents and stop moving the gauge. */
  sawMainChainUsage?: boolean;
  /** The window the CLI itself reported for this session (usage bridge);
   *  preferred over the model's window and the estimate once known. */
  reportedContextWindow?: number;
  /** True once the office was told this agent's context (agentContextUsage),
   *  so a 0 after /clear is a real reading, re-sent on every connect. */
  contextReported?: boolean;

  // -- Agent Teams --
  teamName?: string;
  agentName?: string;
  /** True when teamName was read from the session's own record tags (tmux/
   *  inline teams, teammate sessions). Tag identity is authoritative: spawn-
   *  result re-latching (implicit-team generations on resume) only applies to
   *  tag-less leads. Transient — not persisted. */
  teamNameFromTags?: boolean;
  isTeamLead?: boolean;
  leadAgentId?: number;
  /** True when lead spawns teammates via tmux (run_in_background Agent calls) */
  teamUsesTmux?: boolean;
  /** For a promoted anonymous background agent (teams OFF): the lead's Agent
   *  tool_use id that spawned it. Links this character to the lead's
   *  backgroundSpawns entry so the queue-operation completion removes it. */
  spawnToolUseId?: string;
  /** Tool ids of spawn calls whose input carried a `name` — teammates-to-be.
   *  Every agentToolStart (re-)broadcast for these carries isTeammateSpawn so
   *  the webview never creates a Subtask ghost for them. Transient, lazily
   *  created, never persisted. */
  teammateSpawnToolIds?: Set<string>;

  // -- Avatar customization --
  /** Preferred character palette (0-5). If undefined, auto-assigned for diversity. */
  palette?: number;
  /** Which copy of its character the agent is (0 = the first, n = its nth repeat). */
  repeat?: number;
  /** The seat it asks for when it appears (a resumed conversation's old seat);
   *  the office seats it elsewhere when that one is taken. */
  seatId?: string;
  /** The Visit its character is on, if any (server/src/visits.ts). Never persisted. */
  visit?: AgentVisit;
}
