import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isRecord } from '../../../../../core/src/isRecord.js';
import { normalizeProjectPath } from '../../../../../core/src/normalizeProjectPath.js';
import type { PermissionMode } from '../../../../../core/src/permissionMode.js';
import type {
  AgentEvent,
  HookProvider,
  SessionWhereabouts,
} from '../../../../../core/src/provider.js';
import {
  BASH_COMMAND_DISPLAY_MAX_LENGTH,
  TASK_DESCRIPTION_DISPLAY_MAX_LENGTH,
} from '../../../constants.js';
import { executableOnPath } from '../../../executableOnPath.js';
import {
  areHooksInstalled as installerAreHooksInstalled,
  installHooks as installerInstallHooks,
  uninstallHooks as installerUninstallHooks,
} from './claudeHookInstaller.js';
import { claudeSignIn } from './claudeSignIn.js';
import { claudeTeamProvider } from './claudeTeamProvider.js';
import { claudeUsageBridge } from './claudeUsageBridge.js';
import { CONSENT_DISCLOSURE, CONSENT_INSTALL_HEADLINE, CONSENT_SUMMARY } from './consentCopy.js';
import {
  CLAUDE_BASH_CD_PREFIX_PATTERN,
  CLAUDE_LARGE_CONTEXT_WINDOW,
  CLAUDE_MCP_TOOL_PREFIX,
  CLAUDE_MCP_TOOL_SEPARATOR,
  CLAUDE_SMALL_CONTEXT_MODEL_PATTERN,
  CLAUDE_SMALL_CONTEXT_WINDOW,
  CLAUDE_SUBAGENT_TOOLS,
  CLAUDE_TERMINAL_NAME_PREFIX,
} from './constants.js';
import { conversationTitle } from './conversationTitle.js';
import { isInheritedClaudeSessionEnv } from './sessionEnv.js';
import { claudeSessionMessaging } from './sessionMessaging.js';
import { claudeSkillPackaging } from './skillPackaging.js';
import { claudeTrustPromptKeys } from './trustPrompt.js';
import { claudeWorktreeConvention } from './worktreeConvention.js';

// ── formatToolStatus: moved from src/transcriptParser.ts ──

/**
 * An MCP tool's own name. Claude Code addresses them `mcp__<server>__<tool>`,
 * and the server half repeats for every tool it offers: in a label clipped to
 * the office's width it is often all that survives, so two different tools of
 * one server read alike. The tool's own name is what follows the server, and
 * it may hold the separator itself. An address that doesn't follow the
 * convention is left as it stands.
 */
function mcpToolName(toolName: string): string {
  if (!toolName.startsWith(CLAUDE_MCP_TOOL_PREFIX)) return toolName;
  const [, ...own] = toolName.slice(CLAUDE_MCP_TOOL_PREFIX.length).split(CLAUDE_MCP_TOOL_SEPARATOR);
  return own.join(CLAUDE_MCP_TOOL_SEPARATOR) || toolName;
}

/**
 * The command a leading `cd` hides. Agents routinely run `cd <somewhere> && …`,
 * and the path is both the longest part and the one the office already shows
 * beside the activity (the agent's Directory), so the command itself is what
 * the clip below drops. Chained `cd`s go too. A command that is only a `cd`
 * keeps its text: there is nothing else to show.
 */
function commandRun(command: string): string {
  let rest = command.trim();
  for (;;) {
    const match = CLAUDE_BASH_CD_PREFIX_PATTERN.exec(rest);
    if (!match) break;
    rest = match[1].trim();
  }
  return rest || command;
}

export function formatToolStatus(toolName: string, input?: unknown): string {
  const inp = (input ?? {}) as Record<string, unknown>;
  const base = (p: unknown) => (typeof p === 'string' ? path.basename(p) : '');
  switch (toolName) {
    case 'Read':
      return `Reading ${base(inp.file_path)}`;
    case 'Edit':
      return `Editing ${base(inp.file_path)}`;
    case 'Write':
      return `Writing ${base(inp.file_path)}`;
    case 'Bash': {
      const cmd = commandRun((inp.command as string) || '');
      return `Running: ${cmd.length > BASH_COMMAND_DISPLAY_MAX_LENGTH ? cmd.slice(0, BASH_COMMAND_DISPLAY_MAX_LENGTH) + '\u2026' : cmd}`;
    }
    case 'Glob':
      return 'Searching files';
    case 'Grep':
      return 'Searching code';
    case 'WebFetch':
      return 'Fetching web content';
    case 'WebSearch':
      return 'Searching the web';
    case 'Task':
    case 'Agent': {
      const desc = typeof inp.description === 'string' ? inp.description : '';
      return desc
        ? `Subtask: ${desc.length > TASK_DESCRIPTION_DISPLAY_MAX_LENGTH ? desc.slice(0, TASK_DESCRIPTION_DISPLAY_MAX_LENGTH) + '\u2026' : desc}`
        : 'Running subtask';
    }
    case 'AskUserQuestion':
      return 'Waiting for your answer';
    case 'EnterPlanMode':
      return 'Planning';
    case 'NotebookEdit':
      return 'Editing notebook';
    case 'TeamCreate': {
      const teamName = typeof inp.team_name === 'string' ? inp.team_name : '';
      return teamName ? `Creating team: ${teamName}` : 'Creating team';
    }
    case 'SendMessage': {
      const to = typeof inp.to === 'string' ? inp.to : inp.recipient;
      const recipient = typeof to === 'string' ? to : '';
      return recipient ? `-> ${recipient}` : 'Sending message';
    }
    default:
      return `Using ${mcpToolName(toolName)}`;
  }
}

// ── Session dir + launch command ──

/**
 * Where Claude files a workspace's sessions, the first entry being where a new
 * one goes. The CLI names the folder after the path it runs in with symlinks
 * resolved (PWD notwithstanding), so a workspace reached through a symlink has
 * its sessions under the resolved path: that comes first, the path as given
 * after it.
 */
function getSessionDirs(workspacePath: string): string[] {
  let resolved = workspacePath;
  try {
    resolved = fs.realpathSync(workspacePath);
  } catch {
    // Missing: only the path as given.
  }
  const dirs = [sessionDirOf(resolved)];
  if (resolved !== workspacePath) dirs.push(sessionDirOf(workspacePath));
  return [...new Set(dirs)];
}

function sessionDirOf(workspacePath: string): string {
  // Claude stores sessions at ~/.claude/projects/<workspace-path-with-dashes>/.
  const dirName = normalizeProjectPath(workspacePath);
  const projectDir = path.join(os.homedir(), '.claude', 'projects', dirName);

  // Try exact match first.
  if (fs.existsSync(projectDir)) return projectDir;

  // Case-insensitive fallback for Windows: drive letter casing can differ
  // between what VS Code gives us (e.g. "c:\...") and Claude's encoding ("C:\...").
  const projectsRoot = path.join(os.homedir(), '.claude', 'projects');
  try {
    if (fs.existsSync(projectsRoot)) {
      const lowerDirName = dirName.toLowerCase();
      const match = fs.readdirSync(projectsRoot).find((c) => c.toLowerCase() === lowerDirName);
      if (match) return path.join(projectsRoot, match);
    }
  } catch {
    /* ignore scan errors */
  }

  // Return the expected path even if it doesn't exist yet (caller tolerates missing dirs).
  return projectDir;
}

/** Claude Code's `--permission-mode` choices. */
const CLAUDE_PERMISSION_MODES = [
  'default',
  'acceptEdits',
  'plan',
  'auto',
  'dontAsk',
  'bypassPermissions',
] as const;

/**
 * The least office Permission mode (ask < auto < skip) under which a launch
 * may ask for each of Claude Code's modes by name (Claude Code's permission
 * modes docs). The rule: a mode sits under an office mode when it never lets
 * the agent do, without asking the user, something that office mode would
 * have asked about. plan is the one decided exception.
 * - default: asks before edits and commands, as the office's ask does.
 * - dontAsk: denies whatever would prompt instead of asking, so it does less
 *   unasked than default, never more.
 * - acceptEdits: file edits and common filesystem commands (mkdir, touch, mv,
 *   cp) without asking, which ask would ask about; auto lets edits in the
 *   working directory through unasked too and asks about none of these.
 * - plan: edits nothing, so it sits with ask, by the user's decision
 *   (2026-11-26), made knowing it runs without asking the commands the CLI's
 *   own classifier approves (useAutoModeDuringPlan, on by default), which ask
 *   would have asked about.
 * - auto: the office's auto itself.
 * - bypassPermissions: skips every prompt: skip only.
 */
const CLAUDE_PERMISSION_MODE_NEEDS = {
  default: 'ask',
  dontAsk: 'ask',
  acceptEdits: 'auto',
  plan: 'ask',
  auto: 'auto',
  bypassPermissions: 'skip',
} as const satisfies Record<(typeof CLAUDE_PERMISSION_MODES)[number], PermissionMode>;

/** The provider contract's launch options and command (core/src/provider.ts). */
type BuildLaunchCommand = NonNullable<HookProvider['buildLaunchCommand']>;
type LaunchOpts = NonNullable<Parameters<BuildLaunchCommand>[2]>;

function buildLaunchCommand(
  sessionId: string,
  cwd: string,
  opts?: LaunchOpts,
): ReturnType<BuildLaunchCommand> {
  // A resumed session keeps its id and appends to its old transcript.
  const args = [opts?.resume ? '--resume' : '--session-id', sessionId];
  if (opts?.bypassPermissions) args.push('--dangerously-skip-permissions');
  else if (opts?.permissionMode) args.push('--permission-mode', opts.permissionMode);
  if (opts?.model) args.push('--model', opts.model);
  // Added to whatever MCP servers the user configured, never replacing them
  // (no --strict-mcp-config): the file names only the Pixel Office MCP.
  if (opts?.mcpConfig) args.push('--mcp-config', opts.mcpConfig);
  // Loaded for this session only (`--plugin-dir`, one path per flag).
  for (const dir of opts?.pluginDirs ?? []) args.push('--plugin-dir', dir);
  // Claude names an MCP tool mcp__<server>__<tool>; the flag takes one value
  // per tool (its documented form), last before `--` so nothing else is read
  // as a tool.
  const preapproved = opts?.preapprovedMcpTools;
  if (preapproved && preapproved.tools.length > 0) {
    args.push(
      '--allowedTools',
      ...preapproved.tools.map((tool) => `mcp__${preapproved.server}__${tool}`),
    );
  }
  // The starting prompt last, after `--`: --mcp-config takes several values
  // and would swallow it, and a prompt starting with `-` would read as a flag.
  if (opts?.prompt) args.push('--', opts.prompt);
  return { command: 'claude', args, env: { PWD: cwd } };
}

/** Root that holds every Claude session across all workspaces. Used by the
 *  global session scanner ("Watch All Sessions"). */
function getAllSessionRoots(): string[] {
  return [path.join(os.homedir(), '.claude', 'projects')];
}

// ── normalizeHookEvent: the single Claude-specific normalization boundary ──
//
// All raw Claude hook payload fields (tool_name, tool_input, agent_type, etc.) are
// read HERE and HERE ONLY. Downstream (hookEventHandler.ts) sees only the normalized
// AgentEvent union.
//
// PreToolUse and PostToolUse carry the call's `tool_use_id`, so both name the
// same `hook-<tool_use_id>` row: parallel calls (two PreToolUse before either
// PostToolUse) each close their own row. A payload without the id (an older CLI)
// falls back to a minted `hook-<time>` id on PreToolUse and the sentinel
// 'current' on PostToolUse, which the handler resolves to its newest hook tool.
// (hook-* ids, not the real ones: the JSONL path broadcasts under the real id.)

function normalizeHookEvent(
  raw: Record<string, unknown>,
): { sessionId: string; event: AgentEvent; where?: SessionWhereabouts } | null {
  const normalized = normalizeEvent(raw);
  if (!normalized) return null;
  // Every Claude hook payload names the folder the session runs in and its
  // transcript, and both follow an EnterWorktree / ExitWorktree at once
  // (recorded live, server/__tests__/fixtures/enter-worktree/).
  const where: SessionWhereabouts = {};
  if (typeof raw.cwd === 'string' && raw.cwd) where.cwd = raw.cwd;
  if (typeof raw.transcript_path === 'string' && raw.transcript_path) {
    where.transcriptPath = raw.transcript_path;
  }
  return where.cwd || where.transcriptPath ? { ...normalized, where } : normalized;
}

/** The row id a PreToolUse / PostToolUse pair shares, from the call's own id. */
function hookToolIdOf(raw: Record<string, unknown>): string | undefined {
  return typeof raw.tool_use_id === 'string' && raw.tool_use_id
    ? `hook-${raw.tool_use_id}`
    : undefined;
}

function normalizeEvent(
  raw: Record<string, unknown>,
): { sessionId: string; event: AgentEvent } | null {
  const eventName = raw.hook_event_name;
  const sessionId = raw.session_id;
  if (typeof eventName !== 'string' || typeof sessionId !== 'string') return null;

  switch (eventName) {
    case 'PreToolUse': {
      const toolName = typeof raw.tool_name === 'string' ? raw.tool_name : '';
      const toolInput =
        typeof raw.tool_input === 'object' && raw.tool_input !== null
          ? (raw.tool_input as Record<string, unknown>)
          : {};
      return {
        sessionId,
        event: {
          kind: 'toolStart',
          toolId: hookToolIdOf(raw) ?? `hook-${Date.now()}`,
          toolName,
          input: toolInput,
          runInBackground: toolInput.run_in_background === true,
        },
      };
    }

    case 'PostToolUse':
    case 'PostToolUseFailure':
      return { sessionId, event: { kind: 'toolEnd', toolId: hookToolIdOf(raw) ?? 'current' } };

    case 'Stop':
      return { sessionId, event: { kind: 'turnEnd' } };

    case 'UserPromptSubmit':
      // No normalized kind for user prompts yet; silently ignore. No longer
      // installed (it forwarded the prompt text here only to be dropped), but a
      // stale install keeps POSTing it until its next install/uninstall runs,
      // so the drop must stay graceful.
      return null;

    case 'SubagentStart': {
      const agentType = typeof raw.agent_type === 'string' ? raw.agent_type : 'unknown';
      return {
        sessionId,
        event: {
          kind: 'subagentStart',
          parentToolId: 'current',
          toolId: `hook-sub-${agentType}-${Date.now()}`,
          toolName: agentType,
          input: raw,
          runInBackground: raw.run_in_background === true,
        },
      };
    }

    case 'SubagentStop':
      return {
        sessionId,
        event: {
          kind: 'subagentEnd',
          parentToolId: 'current',
          toolId: 'current',
          // Claude names the sub-agent that stopped by its own transcript.
          agentTranscriptPath:
            typeof raw.agent_transcript_path === 'string' ? raw.agent_transcript_path : undefined,
        },
      };

    case 'PermissionRequest':
      // AskUserQuestion asks through the permission dialog, but it is a question
      // for the user, not a tool to approve: Waiting for input.
      return raw.tool_name === 'AskUserQuestion'
        ? { sessionId, event: { kind: 'permissionRequest', question: true } }
        : { sessionId, event: { kind: 'permissionRequest' } };

    case 'Notification': {
      const notificationType =
        typeof raw.notification_type === 'string' ? raw.notification_type : '';
      if (notificationType === 'permission_prompt') {
        return { sessionId, event: { kind: 'permissionRequest' } };
      }
      // idle_prompt says nothing new: Claude Code sends it about a minute after
      // EVERY finished turn left unanswered, question or not, so reading it as
      // Waiting for input marked every idle agent so. The turn already ended
      // on Stop (Done); a question the agent is blocked on is AskUserQuestion's
      // PermissionRequest above.
      return null;
    }

    case 'SessionStart':
      return {
        sessionId,
        event: {
          kind: 'sessionStart',
          source: typeof raw.source === 'string' ? raw.source : undefined,
          transcriptPath: typeof raw.transcript_path === 'string' ? raw.transcript_path : undefined,
          cwd: typeof raw.cwd === 'string' ? raw.cwd : undefined,
        },
      };

    case 'SessionEnd':
      return {
        sessionId,
        event: {
          kind: 'sessionEnd',
          reason: typeof raw.reason === 'string' ? raw.reason : undefined,
        },
      };

    // Agent Teams: a teammate went idle / marked a task complete. Normalize as
    // `subagentTurnEnd` so the team handler can route by the provider's event-specific identity.
    // `reason` discriminates the two so handlers don't read raw eventName.
    case 'TeammateIdle':
      return {
        sessionId,
        event: { kind: 'subagentTurnEnd', parentToolId: 'current', reason: 'idle' },
      };
    case 'TaskCompleted':
      return {
        sessionId,
        event: { kind: 'subagentTurnEnd', parentToolId: 'current', reason: 'completed' },
      };

    // TaskCreated is informational; no AgentEvent shape fits it. Drop. No
    // longer installed for that reason, but stale installs still POST it —
    // keep tolerating it here.
    case 'TaskCreated':
    default:
      return null;
  }
}

// ── A session that moves (EnterWorktree / ExitWorktree) ──

/**
 * The session's new whereabouts when a transcript record says it moved.
 * Claude writes `{type: 'relocated', relocatedCwd}` when a session enters or
 * leaves a worktree mid-session, and `{type: 'worktree-state', worktreeSession:
 * {worktreePath, worktreeBranch, …} | null}` beside it (each repeated on later
 * turns; null on leaving, where `relocated` names the folder it returned to).
 */
/** The text of Claude's synthetic message for a response stream that broke
 *  midway (the CLI does not retry it: the turn just ends there). */
const STREAM_CUT_TEXT = 'API Error: Connection lost mid-response';

/** Claude's "Connection lost mid-response" API error record: an assistant
 *  record the CLI wrote itself (`isApiErrorMessage`), whose text is exactly
 *  that error. Every other API error (a refusal, a login, a usage limit) is not. */
function isStreamCut(record: unknown): boolean {
  if (!isRecord(record) || record.type !== 'assistant' || record.isApiErrorMessage !== true) {
    return false;
  }
  const message = record.message;
  const content = isRecord(message) ? message.content : undefined;
  if (!Array.isArray(content)) return false;
  return content.some(
    (block) =>
      isRecord(block) &&
      block.type === 'text' &&
      typeof block.text === 'string' &&
      block.text.startsWith(STREAM_CUT_TEXT),
  );
}

function sessionMoveFromRecord(record: unknown): SessionWhereabouts | null {
  if (typeof record !== 'object' || record === null) return null;
  const r = record as Record<string, unknown>;
  if (r.type === 'relocated' && typeof r.relocatedCwd === 'string' && r.relocatedCwd) {
    return { cwd: r.relocatedCwd };
  }
  if (r.type === 'worktree-state' && typeof r.worktreeSession === 'object' && r.worktreeSession) {
    const ws = r.worktreeSession as Record<string, unknown>;
    if (typeof ws.worktreePath !== 'string' || !ws.worktreePath) return null;
    return {
      cwd: ws.worktreePath,
      ...(typeof ws.worktreeBranch === 'string' && ws.worktreeBranch
        ? { branch: ws.worktreeBranch }
        : {}),
    };
  }
  return null;
}

// ── Installer wrappers: adapt sync signatures to async interface ──

/** Async so an installer throw (e.g. unparseable settings.json) always reaches
 *  callers as a rejection they can surface, never a sync throw. */
async function installHooks(_serverUrl: string, _authToken: string): Promise<void> {
  await installerInstallHooks();
}

async function uninstallHooks(): Promise<void> {
  await installerUninstallHooks();
}

function areHooksInstalled(): Promise<boolean> {
  return Promise.resolve(installerAreHooksInstalled());
}

/** This provider's first-run consent terms. The strings live in
 *  consentCopy.ts (Claude-specific facts: the event count, the settings
 *  path); the shared consent gate ships them verbatim to the Intro. */
function consentDisclosure(): { headline: string; summary: string; disclosure: string } {
  return {
    headline: CONSENT_INSTALL_HEADLINE,
    summary: CONSENT_SUMMARY,
    disclosure: CONSENT_DISCLOSURE,
  };
}

/** Whether `claude` resolves on PATH, as the office's launches spawn it. */
function isCliInstalled(): boolean {
  return executableOnPath('claude');
}

// ── Context windows ──

/**
 * Window a Claude model's context is measured against.
 *
 * Claude Code writes the model id on every assistant record but never the
 * limit, so this table is the only thing standing between the context gauge and a
 * wrong denominator -- assuming 200k for a 1M model reads five times too full.
 * Unknown ids return undefined so the runtime keeps whatever it already
 * assumed rather than adopting a fresh guess.
 */
export function contextWindowForModel(model: string | undefined): number | undefined {
  if (!model || model === '<synthetic>') return undefined;
  return CLAUDE_SMALL_CONTEXT_MODEL_PATTERN.test(model)
    ? CLAUDE_SMALL_CONTEXT_WINDOW
    : CLAUDE_LARGE_CONTEXT_WINDOW;
}

// ── The provider ──

/** The `--mcp-config` file for one HTTP MCP server: Claude Code's `mcpServers`
 *  JSON, the token as the server's Authorization header. */
function mcpConfigFile(server: { name: string; url: string; token: string }): string {
  const config = {
    mcpServers: {
      [server.name]: {
        type: 'http',
        url: server.url,
        headers: { Authorization: `Bearer ${server.token}` },
      },
    },
  };
  return JSON.stringify(config, null, 2);
}

export const claudeProvider: HookProvider = {
  kind: 'hook',
  id: 'claude',
  displayName: 'Claude Code',
  protocolVersion: 1,

  normalizeHookEvent,

  installHooks,
  uninstallHooks,
  areHooksInstalled,
  consentDisclosure,
  isCliInstalled,
  cliSignIn: claudeSignIn,
  trustPromptKeys: claudeTrustPromptKeys,

  formatToolStatus,
  permissionExemptTools: new Set(['Task', 'Agent', 'AskUserQuestion']),
  subagentToolNames: CLAUDE_SUBAGENT_TOOLS,
  readingTools: new Set(['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch']),
  terminalNamePrefix: CLAUDE_TERMINAL_NAME_PREFIX,
  contextWindowForModel,

  getSessionDirs,
  getAllSessionRoots,
  sessionFilePattern: '*.jsonl',
  sessionMoveFromRecord,
  isStreamCut,
  buildLaunchCommand,
  mcpConfigFile,
  // Claude Code's TUI turns bracketed paste on and leaves the cursor keys normal.
  terminalInputModes: { bracketedPaste: true, applicationCursorKeys: false },
  isInheritedSessionEnv: isInheritedClaudeSessionEnv,
  permissionModes: CLAUDE_PERMISSION_MODES,
  bypassPermissionMode: 'bypassPermissions',
  permissionModeNeeds: CLAUDE_PERMISSION_MODE_NEEDS,
  // Asks before edits and commands. Named on every ask launch: a session
  // started with no mode is in auto since Claude Code v2.1.283 (`manual` is
  // the same mode's newer name, v2.1.200+; `default` is taken by every version).
  askPermissionMode: 'default',
  // Auto mode: safe actions go through, risky ones still ask.
  autoPermissionMode: 'auto',
  // The CLI's alias for its newest Opus.
  mostCapableModel: 'opus',
  skills: claudeSkillPackaging,
  conversationTitle,
  sessionMessaging: claudeSessionMessaging,
  worktrees: claudeWorktreeConvention,

  team: claudeTeamProvider,
  usageBridge: claudeUsageBridge,
};
