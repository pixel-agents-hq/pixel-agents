/**
 * Standalone agent launch: the PTY-backed counterpart to the VS Code adapter's
 * launchNewTerminal().
 *
 * This deliberately MIRRORS adapters/vscode/agentManager.ts rather than sharing
 * a core seam with it: that function imports `vscode` (so it can't move into
 * server/) and takes twelve positional dependencies, so unifying the two would
 * mean rewriting the whole VS Code lifecycle -- out of scope here and a certain
 * conflict with the sibling branches. What IS shared is the thing that matters:
 * both use codexLaunch for Codex, and provider.buildLaunchCommand plus
 * adoptResumedTranscript for Claude Code.
 * Unifying the hosting is deferred (docs/design/standalone-terminal.md).
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import type { Directory } from '../../../core/src/messages.js';
import { isPcShellId } from '../../../core/src/pcShells.js';
import type { HookProvider } from '../../../core/src/provider.js';
import type { PersistedAgent } from '../../../core/src/schemas.js';
import { restoredAgentInit } from '../agentPersistence.js';
import type { AgentRuntime } from '../agentRuntime.js';
import { createAgentState } from '../agentState.js';
import type { AgentStateStore } from '../agentStateStore.js';
import { JSONL_POLL_INTERVAL_MS, RESUME_FALLBACK_POLLS } from '../constants.js';
import { clearContextUsage } from '../contextUsage.js';
import { startFileWatching } from '../fileWatcher.js';
import { directoryNameFor } from '../hostDirectory.js';
import { type AgentMcpAccess, officeMcpLaunchExtras } from '../mcp/officeMcp.js';
import { gistOf } from '../messageShow.js';
import { assignPaletteIfNeeded } from '../paletteAssigner.js';
import { codexLaunch, codexSessions, isCodexMarker } from '../providers/codex/launch.js';
import { adoptResumedTranscript } from '../resumedTranscript.js';
import { transcriptFileName } from '../transcriptNames.js';
import type { AgentState } from '../types.js';
import { retireWorktreesLeftBy } from '../worktreeLeave.js';
import type { CheckedLaunchAsks } from './launchAsks.js';
import { inheritedEnv, terminalEnv } from './terminalEnv.js';
import type { TerminalSession, TerminalSessions } from './terminalSessions.js';
import { answerTrustPrompt, trustsDirectories } from './trustPrompt.js';

export interface LaunchStandaloneAgentDeps {
  store: AgentStateStore;
  runtime: AgentRuntime;
  ptyManager: TerminalSessions;
  provider: HookProvider;
  /** The Pixel Office MCP's per-agent access (absent = agents get no MCP). */
  mcp?: AgentMcpAccess;
}

export interface LaunchStandaloneAgentOptions {
  codex?: boolean;
  /** The Directory launched into, as the launch request named it (resolved by
   *  the caller): the agent's name, its default characters and, through the
   *  name, its Area seating. Absent = a launch into no Directory, named after
   *  its folder. Never derived here from the folder the process runs in. */
  directory?: Directory;
  /** The folder the process runs in. Defaults to the Directory's path, else
   *  the server's cwd (also the Directory standalone contributes as its host
   *  entry). It need not be the Directory's path. */
  cwd?: string;
  /** What the launch asks for, checked (launchAsks.ts): its permissions
   *  (the host's Permission mode, or a mode asked that it allows), Nickname,
   *  model, first message and seat. Absent = none asked, permissions not skipped. */
  asks?: CheckedLaunchAsks;
  /** The character picked from the roster (a palette index). Out of range or
   *  absent, the Directory's default characters apply, else a random pick. */
  palette?: number;
  /** Resume this past session instead of starting a new one: same session
   *  id, same transcript (read from its end), and the seat its agent sat in
   *  when that one is free. */
  resume?: { sessionId: string; transcript: string; seatId?: string };
  /** The Worktree `cwd` is, when the launch made one: its agent wears the
   *  marker and branch (still named after `directory`). */
  worktree?: AgentState['worktree'];
  /** The new session's id, when the caller already chose it (a Worktree
   *  records the session it was made for). Absent = a fresh UUID. */
  sessionId?: string;
  /** Pixel Office MCP tools it may call without a prompt (the tutorial
   *  agent's read-only ones); only with the MCP given. */
  preapprovedMcpTools?: readonly string[];
  /** A plugin folder this session alone loads (the tutorial's onboarding skill). */
  pluginDir?: string;
  cols?: number;
  rows?: number;
}

/**
 * Spawn a Claude agent in a PTY and register it with the runtime.
 * Returns the new agent id, or null when the terminal is unavailable.
 */
export function launchStandaloneAgent(
  deps: LaunchStandaloneAgentDeps,
  options: LaunchStandaloneAgentOptions = {},
): number | null {
  const { store, runtime, ptyManager, provider } = deps;

  if (!ptyManager.isAvailable()) {
    console.error(`[Pixel Agents] Terminal: cannot launch -- ${ptyManager.unavailableReason()}`);
    return null;
  }

  const directory = options.directory;
  const cwd = options.cwd ?? directory?.path ?? process.cwd();
  const sessionId = options.resume?.sessionId ?? options.sessionId ?? crypto.randomUUID();

  if (!provider.buildLaunchCommand) {
    console.error('[Pixel Agents] Terminal: provider.buildLaunchCommand is not implemented');
    return null;
  }

  const dirs = options.codex ? [codexSessions()] : (provider.getSessionDirs?.(cwd) ?? []);
  if (dirs.length === 0) {
    console.error('[Pixel Agents] Terminal: provider returned no session dirs');
    return null;
  }
  // A resumed session's transcript is wherever the CLI filed it (under the
  // Directory's resolved path, when it was reached through a symlink).
  const jsonlFile =
    options.resume?.transcript ??
    path.join(dirs[0], transcriptFileName(sessionId, provider.sessionFilePattern));
  const projectDir = path.dirname(jsonlFile);

  const id = store.nextAgentId.current++;

  // The Pixel Office MCP, when the user consented: a config file holding a
  // token minted for this agent alone (the path on the command line, never
  // the token). Launches and resumes alike.
  const mcpConfig = options.codex ? undefined : deps.mcp?.configFor(id);
  const launch = options.codex
    ? codexLaunch(sessionId)
    : provider.buildLaunchCommand(sessionId, cwd, {
        bypassPermissions: options.asks?.bypassPermissions,
        resume: options.resume !== undefined,
        mcpConfig,
        permissionMode: options.asks?.permissionMode,
        model: options.asks?.model,
        prompt: options.asks?.firstMessage,
        ...officeMcpLaunchExtras(mcpConfig, options.preapprovedMcpTools, options.pluginDir),
      });

  const agent = createAgentState({
    id,
    sessionId,
    // Not external: this server owns the process. External agents are the ones
    // adopted from someone else's terminal, and they're what the stale-check and
    // restore paths act on -- a PTY agent must be excluded from both.
    isExternal: false,
    projectDir,
    jsonlFile,
    // The character's origin label (and its Area-mapping key): the name of the
    // Directory it was launched into, as the user named it — so an entry called
    // "Side Project" labels its agents that, not "side-project", and the Areas
    // it was assigned in the modal actually match. Falls back to the basename
    // for a launch into no Directory at all.
    directoryName: directory?.name ?? directoryNameFor(cwd),
    providerId: options.codex ? 'codex' : provider.id,
    seatId: options.asks?.seatId ?? options.resume?.seatId,
    worktree: options.worktree,
    nickname: options.asks?.nickname ?? (options.codex ? 'Codex' : undefined),
    ...(options.asks?.launchedBy !== undefined
      ? {
          launchedBy: {
            id: options.asks.launchedBy.id,
            ...(options.asks.launchedBy.gist !== undefined
              ? { gist: gistOf(options.asks.launchedBy.gist) }
              : {}),
          },
        }
      : {}),
    // Where its session runs: a hook naming this folder is no move.
    cwd,
  });
  if (options.resume) {
    // Its history is the past: replaying it would resurrect finished tools.
    try {
      agent.fileOffset = fs.statSync(agent.jsonlFile).size;
    } catch {
      // No transcript after all: read it from the start once it appears.
    }
  }

  // Server-side, like every other creation path: the palette rides the
  // agentCreated broadcast and is persisted with the agent, so a reload
  // restores the same character without the webview having to save it back.
  assignPaletteIfNeeded(agent, store, { picked: options.palette, directory });

  let session;
  try {
    session = ptyManager.create({
      agentId: id,
      command: launch.command,
      args: launch.args,
      cwd,
      // The locale too (terminalEnv), here as well as in the PTY: a PTY host
      // started by an older server spawns with the env it is handed.
      env: terminalEnv({
        ...inheritedEnv(options.codex ? { isInheritedSessionEnv: isCodexMarker } : provider),
        ...launch.env,
      }),
      cols: options.cols,
      rows: options.rows,
    });
  } catch (err) {
    // Roll the id back so a failed spawn doesn't burn an agent id, and take
    // back the token no agent will ever use.
    deps.mcp?.revoke(id);
    store.nextAgentId.current--;
    console.error(`[Pixel Agents] Terminal: spawn failed: ${String(err)}`);
    return null;
  }

  admitTerminalAgent(deps, agent, session);
  // --trust-directories: the CLI's trust question, should this folder raise it, is answered for the user.
  if (!options.codex && trustsDirectories()) {
    void answerTrustPrompt(session, provider, () => ptyManager.get(id) === session).then(
      (answered) => {
        if (answered) console.log(`[Pixel Agents] Terminal: trusted ${cwd} for agent ${id}`);
      },
    );
  }
  // A fresh session starts with an empty context: a full gauge from the spawn on.
  // A resumed one keeps its gauge, read from its transcript.
  if (!options.resume) clearContextUsage(id, store);
  runtime.activeAgentId.current = id;
  store.persist();

  const pid = session.pid !== null ? ` (pid ${session.pid})` : '';
  const what = options.resume ? `resumed session ${sessionId}` : `spawned ${launch.command}`;
  console.log(`[Pixel Agents] Terminal: Agent ${id} - ${what}${pid} in ${cwd}`);
  return id;
}

/**
 * Bring back the agents whose terminals outlived the last server (only the
 * PTY host keeps them; in process there are none). Runs before the server
 * accepts connections, so the first office to connect already sees them —
 * and before anything persists, which would drop them from the saved list.
 *
 * Each agent is rebuilt from the saved list (team, look, spawns): shutting
 * down never empties it. Its transcript is read from its current end: what it
 * did while no server was watching is history, and replaying it would
 * resurrect finished tools.
 */
export function reattachTerminalAgents(deps: LaunchStandaloneAgentDeps): number[] {
  const { store, ptyManager } = deps;
  const saved = new Map(store.loadPersistedAgents().map((p) => [p.id, p]));
  const restored: number[] = [];

  for (const session of ptyManager.survivors()) {
    const id = session.agentId;
    // A PC shell's terminal, not an agent's: its own id space, never an agent id.
    if (isPcShellId(id)) continue;
    // Never hand a new launch an id a live terminal still holds.
    if (id >= store.nextAgentId.current) store.nextAgentId.current = id + 1;
    if (store.has(id)) continue;
    const record = saved.get(id);
    if (!record) {
      console.warn(
        `[Pixel Agents] Terminal: Agent ${id} - running in the PTY host with no saved record; left out of the office.`,
      );
      continue;
    }

    // Restored from where the transcript really is: the finished-spawn check
    // must read the same file the agent will watch.
    const agent = createAgentState({
      ...restoredAgentInit(
        record.providerId === 'codex' ? record : relocatedRecord(deps.provider, record),
      ),
      isExternal: false,
      providerId: record.providerId === 'codex' ? 'codex' : deps.provider.id,
    });
    try {
      agent.fileOffset = fs.statSync(agent.jsonlFile).size;
    } catch {
      // No transcript yet: it starts from the beginning once it appears.
    }
    assignPaletteIfNeeded(agent, store);
    admitTerminalAgent(deps, agent, session);
    restored.push(id);
    console.log(`[Pixel Agents] Terminal: Agent ${id} - reattached (pid ${session.pid})`);
  }

  if (restored.length > 0) store.persist();
  return restored;
}

/**
 * The saved record with its transcript where it really is, when that isn't
 * where the record says. Older servers saved the path under the Directory as
 * given, but the CLI files it under the symlink-resolved path, so such an
 * agent never got its transcript (and none of its sub-agents) watched. The
 * session id is a UUID, so the one `<sessionId>.jsonl` under the session roots
 * is its own. Returns the record itself when nothing moved.
 */
function relocatedRecord(provider: HookProvider, record: PersistedAgent): PersistedAgent {
  if (fs.existsSync(record.jsonlFile)) return record;
  const name = path.basename(record.jsonlFile);
  for (const root of provider.getAllSessionRoots?.() ?? []) {
    let dirs: string[];
    try {
      dirs = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const dir of dirs) {
      const file = path.join(root, dir, name);
      if (!fs.existsSync(file)) continue;
      console.log(`[Pixel Agents] Terminal: Agent ${record.id} - transcript found at ${file}`);
      return { ...record, jsonlFile: file, projectDir: path.dirname(file) };
    }
  }
  return record;
}

/** What every agent with a terminal gets, launched or reattached: a place in
 *  the office, its drawer tab, its removal when the process ends, and its
 *  transcript watched. */
function admitTerminalAgent(
  deps: LaunchStandaloneAgentDeps,
  agent: AgentState,
  session: TerminalSession,
): void {
  const { store, runtime } = deps;
  const id = agent.id;

  // Pre-register the expected JSONL so the project scanner doesn't mistake it
  // for a /clear file, exactly as the VS Code path does.
  runtime.knownJsonlFiles.add(agent.jsonlFile);
  store.set(id, agent);
  if (agent.providerId !== 'codex') runtime.registerAgent(agent.sessionId, id);

  // Tell the UI a terminal exists for this agent, so the drawer opens a tab.
  // A separate message (rather than a field on agentCreated) keeps the protocol
  // change additive for the sibling branches.
  store.broadcast({ type: 'terminalSessionOpened', agentId: id });

  // The terminal closing is this surface's equivalent of VS Code's
  // "terminal closed -> clean up orphan" pass in fileWatcher.
  session.onExit((exit) => {
    console.log(`[Pixel Agents] Terminal: Agent ${id} - exited (code ${exit.exitCode})`);
    store.broadcast({ type: 'terminalSessionClosed', agentId: id, exitCode: exit.exitCode });
    if (store.has(id)) {
      runtime.unregisterAgent(agent.sessionId);
      runtime.closeAgent(id);
    }
    // Its process is gone (however it left: the card's x, /exit, the
    // terminal ending): the leave rules apply once no other agent runs in
    // its Worktree. In the background — closing never waits on git.
    void retireWorktreesLeftBy(store, agent);
  });

  if (agent.providerId !== 'codex') startJsonlPoll(deps, id, agent);
}

/**
 * Wait for the session's JSONL to appear, then start watching it.
 *
 * Hooks (the default) already route by sessionId, so this is what backfills tool
 * content and keeps hooks-off working at all. A launch names its transcript up
 * front (a fresh --session-id, or the --resume'd one), but the user can still
 * `/resume` another conversation in the terminal before the first one writes
 * anything: past `RESUME_FALLBACK_POLLS` with the expected file still missing,
 * the agent is moved to the newest transcript in its project dir that appeared
 * after the launch and no other agent reads.
 */
function startJsonlPoll(deps: LaunchStandaloneAgentDeps, id: number, agent: AgentState): void {
  const { store, runtime } = deps;
  const launchedAt = Date.now();
  let pollCount = 0;

  const timer = setInterval(() => {
    pollCount++;
    try {
      if (!fs.existsSync(agent.jsonlFile)) {
        if (pollCount === RESUME_FALLBACK_POLLS) {
          console.warn(
            `[Pixel Agents] Terminal: Agent ${id} - JSONL not found after ${(RESUME_FALLBACK_POLLS * JSONL_POLL_INTERVAL_MS) / 1000}s. Expected: ${agent.jsonlFile}`,
          );
        } else if (pollCount > RESUME_FALLBACK_POLLS && store.has(id)) {
          adoptResumedTranscript({
            id,
            store,
            projectDir: agent.projectDir,
            since: launchedAt,
            sessionFilePattern: deps.provider.sessionFilePattern,
            timers: runtime,
            persist: () => store.persist(),
            stopPolling: () => {
              clearInterval(timer);
              runtime.jsonlPollTimers.delete(id);
            },
          });
        }
        return;
      }
      clearInterval(timer);
      runtime.jsonlPollTimers.delete(id);
      // The agent may have been closed while we waited.
      if (!store.has(id)) return;
      console.log(
        `[Pixel Agents] Terminal: Agent ${id} - found JSONL ${path.basename(agent.jsonlFile)}`,
      );
      startFileWatching(
        id,
        agent.jsonlFile,
        store,
        runtime.fileWatchers,
        runtime.pollingTimers,
        runtime.waitingTimers,
        runtime.permissionTimers,
      );
    } catch {
      // File may not exist yet, or vanished mid-check; keep polling.
    }
  }, JSONL_POLL_INTERVAL_MS);

  runtime.jsonlPollTimers.set(id, timer);
}
