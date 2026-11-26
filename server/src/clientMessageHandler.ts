import type { StateAdapter } from '../../core/src/adapter.js';
import type { Directory, SetSound, SetSoundEnabled } from '../../core/src/messages.js';
import { rosterPick } from '../../core/src/paletteUtils.js';
import { offeredPermissionModes, type PermissionMode } from '../../core/src/permissionMode.js';
import type { HookProvider } from '../../core/src/provider.js';
import { resendAgentActivity } from './agentActivityResend.js';
import { buildAgentDiagnostics } from './agentDiagnostics.js';
import { setAgentLabel, storedAgentLabel } from './agentLabels.js';
import { existingAgentNicknames, existingAgentWorktrees } from './agentMessages.js';
import type { AgentRuntime } from './agentRuntime.js';
import type { AgentStateStore } from './agentStateStore.js';
import type { LoadedAssets, LoadedCharacterSprites, LoadedPetSprites } from './assetLoader.js';
import { cardOrderMessage, saveCardOrder } from './cardOrder.js';
import {
  characterProfilesLoadedMessage,
  handleCharacterProfilesClientMessage,
  refusedSaveAnswer,
} from './characterProfilesPersistence.js';
import { cliSignIns } from './cliSignIn.js';
import {
  getHooksConsent,
  getHooksEnabled,
  readConfig,
  setHooksEnabled,
  writeConfig,
} from './configPersistence.js';
import { MAX_CHARACTER_REPEAT, TERMINAL_REQUIRES_TOKEN_REASON } from './constants.js';
import {
  conversationLimitsFrom,
  conversationQueryFrom,
  listConversations,
  liveSessions,
  recordConversationLooks,
  searchConversations,
} from './conversations.js';
import {
  directoryAt,
  handleDirectoryClientMessage,
  type HostDirectoryEntry,
  KEY_SHOW_HOST_DIRECTORIES,
  listDirectories,
  shownHostDirectories,
} from './directories.js';
import { collectDirectorySuggestions } from './directorySuggestions.js';
import { hostDirectory } from './hostDirectory.js';
import { readLayoutFromFile, writeLayoutToFile } from './layoutPersistence.js';
import type { OfficeMcpFeature } from './mcp/composeOfficeMcp.js';
import { getPaletteCount } from './paletteAssigner.js';
import { handlePcShellMessage, type PcShellRegistry, type PcShellView } from './pcShells.js';
import type { ConsentEffects } from './providers/hook/consentExecutor.js';
import { applyConsentChoice } from './providers/hook/consentExecutor.js';
import {
  hooksConsentRequest,
  hooksStatusMessage,
  replayIntroAsks,
} from './providers/hook/consentGate.js';
import { claudeProvider, hookProviderById, hookProviders } from './providers/index.js';
import { recentCharactersMessage } from './recentCharacters.js';
import { handleSoundMessage, soundSettingsOf } from './soundMessages.js';
import { parseUploadDirectory, resolveUploadDirectory } from './terminal/fileUploads.js';
import { closeStandaloneAgent } from './terminal/standaloneClose.js';
import {
  KEY_PERMISSION_MODE,
  launchIntoDirectory,
  type LaunchOutcome,
  permissionModeOf,
  resumeInDirectory,
  type StandaloneLaunchDeps,
} from './terminal/standaloneLaunches.js';
import type { TerminalSessions } from './terminal/terminalSessions.js';
import { applyUsageBridgeChoice, usageSnapshotMessages } from './usageLimits.js';
import { visitSnapshot } from './visits.js';
import { worktreeRejectedMessage } from './worktreeLaunch.js';
import {
  handleCloseAgent,
  handleDecideWorktree,
  handleRequestWorktrees,
  sendWorktreesSnapshot,
} from './worktreeLeave.js';
import { handleRequestWorktreeOptions, launchWorktreeChoices } from './worktreeOptions.js';
import { worktreeLocations } from './worktreeResume.js';

type WsSend = (message: Record<string, unknown>) => void;

/** Async hook toggle side effect (install/uninstall + script copy). Provided by cli.ts. */
export type SetHooksEnabledSideEffect = (
  providerId: string,
  enabled: boolean,
) => Promise<void> | void;

/**
 * Reload server-side assets after an external-asset-directory change and
 * re-broadcast the updated sprites to the requesting client. Provided by cli.ts,
 * which owns the dist root needed to re-run the loaders.
 */
export type ReloadAssetsSideEffect = (send: WsSend) => Promise<void> | void;

/** Cached assets loaded at server startup. Sent to each WebSocket client on webviewReady. */
export interface AssetCache {
  characters: LoadedCharacterSprites;
  pets: LoadedPetSprites | null;
  floorTiles: string[][][] | null;
  wallTiles: string[][][][] | null;
  carpetTiles: string[][][][] | null;
  furniture: LoadedAssets | null;
  defaultLayout: Record<string, unknown> | null;
}

export interface ClientMessageContext {
  store: AgentStateStore;
  runtime?: AgentRuntime;
  cache: AssetCache | null;
  /** Install/uninstall hooks side effect. Needs server url+token known only to cli.ts. */
  onSetHooksEnabled?: SetHooksEnabledSideEffect;
  /** Reload assets after an external-asset-directory change. Needs the dist root, known only to cli.ts. */
  onReloadAssets?: ReloadAssetsSideEffect;
  /**
   * Whether this client may change ANYTHING. An unprivileged client is
   * read-only: it may load and watch the office (`webviewReady`) and every
   * other message is refused at the top of handleClientMessage. Decided
   * per-connection by the transport (wsAuth.standaloneHandshakeVerdict, or the
   * embedded Bearer token); defaults to false so a caller that forgets to pass
   * it gets the safe answer.
   */
  privileged?: boolean;
  /** The package root holding dist/hooks/, from which the Usage Bars toggle
   *  installs the status line bridge. Absent = this host cannot install it. */
  packageRoot?: string;
  /** PTY terminals for standalone-launched agents. Absent in VS Code embedded
   *  mode, where the editor owns terminal lifecycle. */
  ptyManager?: TerminalSessions;
  /** The surface's PC shells as every office sees them: the list in each
   *  connect's snapshot, and their ids in the card order. Both surfaces. */
  pcShells?: PcShellView;
  /** The PC shells opened and closed over /ws, by privileged offices only (the
   *  gate above every message). Standalone only: VS Code's are opened by its
   *  own webview, never by its embedded server's /ws clients. */
  pcShellControl?: PcShellRegistry;
  /** The Pixel Office MCP, on a server that offers it: launches and resumes
   *  get its per-agent config; its consent and settings messages, the editing
   *  lock and the editor's "Undo <agent>'s edit" are answered. Absent = no MCP,
   *  those messages ignored. */
  officeMcp?: OfficeMcpFeature;
  /** This connection, as the editing lock keys its report (dropped when it closes). */
  client?: object;
}

// ── Setting key constants (mirror adapters/vscode/constants.ts) ──
const KEY_LAST_SEEN_VERSION = 'pixel-agents.lastSeenVersion';
const KEY_GHOST_HEADLESS_AGENTS = 'pixel-agents.ghostHeadlessAgents';
const KEY_WATCH_ALL_SESSIONS = 'pixel-agents.watchAllSessions';
const KEY_SHOW_AREAS = 'pixel-agents.showAreas';
const KEY_UPLOAD_DIRECTORY = 'pixel-agents.uploadDirectory';

/** The provider whose conversations the sidebar lists and resumes: the first
 *  that names them and can launch (HookProvider.conversationTitle). */
const conversationProvider = hookProviders.find(
  (provider) => provider.conversationTitle && provider.buildLaunchCommand,
);

/**
 * This host's own Directory contribution: the directory the server was started
 * from. Gated on ptyManager for the same reason directoriesLoaded is — no
 * ptyManager means VS Code embedded mode, whose adapter contributes its
 * workspace folders instead and must not have this server's cwd added to them.
 */
function hostDirectoriesFor(ctx: Pick<ClientMessageContext, 'ptyManager'>): HostDirectoryEntry[] {
  return ctx.ptyManager ? [hostDirectory()] : [];
}

/**
 * The host Directories the drawer lists: all of them while the host's Show
 * setting is on, none while it is off (the default). Only the LIST is gated --
 * a launch still names its agent from hostDirectoriesFor, so an agent started
 * in the start directory keeps its name (and its Area mapping) either way, and
 * a hidden start directory becomes something the suggestions can offer.
 */
function shownHostDirectoriesFor(
  ctx: Pick<ClientMessageContext, 'store' | 'ptyManager'>,
): HostDirectoryEntry[] {
  return shownHostDirectories(ctx.store.getAdapter(), hostDirectoriesFor(ctx));
}

/**
 * The Directory a launch request names: the one at its `directoryPath` (no
 * path = the server cwd, the host entry), or none when the path is no
 * Directory. Matched against every host Directory, shown or not, so a hidden
 * start directory still names its agents. The launcher gets it explicitly,
 * beside the folder to run in, and never re-derives it from that folder.
 */
function launchDirectoryFor(
  ctx: ClientMessageContext,
  directoryPath: string | undefined,
): Directory | undefined {
  return directoryAt(directoryPath ?? process.cwd(), hostDirectoriesFor(ctx));
}

/** A launch or resume the office is told it couldn't make (`worktreeRejected`). */
function answerRejected(outcome: LaunchOutcome, send: WsSend): void {
  if (!outcome.ok && outcome.rejectedAt !== undefined) {
    send({ ...worktreeRejectedMessage(outcome.rejectedAt, outcome.reason) });
  }
}

/** What this client's launches and resumes run with. */
function launchDepsFor(
  ctx: ClientMessageContext,
  runtime: AgentRuntime,
  ptyManager: TerminalSessions,
): StandaloneLaunchDeps {
  return {
    store: ctx.store,
    runtime,
    ptyManager,
    provider: claudeProvider,
    mcp: ctx.officeMcp,
    hostDirectories: hostDirectoriesFor(ctx),
  };
}

/** The drawer's Directories as this client is sent them (shown host entries + the user's). */
function directoriesMessage(ctx: Pick<ClientMessageContext, 'store' | 'ptyManager'>) {
  return {
    type: 'directoriesLoaded',
    directories: listDirectories(shownHostDirectoriesFor(ctx)),
  } as const;
}

/**
 * What standalone re-sends to every office when what names characters by index
 * moved (the Directories' default characters, the roster's recency): after a
 * Characters-view save or an agent's Character edit.
 */
export function sharedCharacterRefsMessages(
  ctx: Pick<ClientMessageContext, 'store' | 'ptyManager'>,
) {
  return [directoriesMessage(ctx), recentCharactersMessage()] as const;
}

/**
 * Handle incoming ClientMessage from a WebSocket client.
 *
 * In standalone mode, the server is the authority for all state: assets,
 * layout, settings, agents. Assets are loaded once at startup and cached
 * in memory. Each connecting client receives the full state on webviewReady.
 */
export function handleClientMessage(
  msg: Record<string, unknown>,
  send: WsSend,
  ctx: ClientMessageContext,
): void {
  const { store, runtime } = ctx;
  const adapter = store.getAdapter();

  // Tokenless is read-only. Refused HERE, once, rather than per message, so a
  // message type added later is privileged by default instead of open until
  // someone remembers to gate it.
  if (!ctx.privileged && msg.type !== 'webviewReady') {
    refuseReadOnly(msg, send, ctx);
    return;
  }

  switch (msg.type) {
    case 'webviewReady':
      handleWebviewReady(send, ctx);
      break;

    case 'launchAgent': {
      // Standalone can launch: the agent runs in a server-side PTY streamed to
      // the browser drawer (a shell running as the operator -- privileged, like
      // every message past the read-only gate above). The Permission mode is a
      // persisted per-host setting, never a per-launch field: the client sends
      // only where to launch (no directoryPath = the server cwd).
      if (!runtime || !ctx.ptyManager) break;
      void launchIntoDirectory(launchDepsFor(ctx, runtime, ctx.ptyManager), {
        directoryPath: msg.directoryPath as string | undefined,
        palette: rosterPick(msg.palette, getPaletteCount()),
        worktree: msg.worktree === true ? launchWorktreeChoices(msg) : undefined,
      })
        .then((outcome) => answerRejected(outcome, send))
        .catch((err: unknown) => console.error('[Pixel Agents] Launch failed:', err));
      break;
    }

    case 'requestConversations': {
      if (!ctx.ptyManager || !conversationProvider) break;
      // Each Directory's Worktrees too (Claude Code's are found through git).
      const directories = listDirectories(shownHostDirectoriesFor(ctx));
      void worktreeLocations(directories)
        .then((worktreesOf) =>
          send({
            type: 'conversationsLoaded',
            directories: listConversations(
              directories,
              conversationProvider,
              liveSessions(store),
              worktreesOf,
              conversationLimitsFrom(msg.limits),
            ),
          }),
        )
        .catch((err: unknown) => console.error('[Pixel Agents] Conversations: failed:', err));
      break;
    }

    case 'searchConversations': {
      if (!ctx.ptyManager || !conversationProvider) break;
      const query = conversationQueryFrom(msg);
      if (!query) break;
      const directories = listDirectories(shownHostDirectoriesFor(ctx));
      void worktreeLocations(directories)
        .then((worktreesOf) =>
          send({
            type: 'conversationSearchResults',
            ...query,
            ...searchConversations(
              directories,
              conversationProvider,
              liveSessions(store),
              worktreesOf,
              query,
            ),
          }),
        )
        .catch((err: unknown) => console.error('[Pixel Agents] Conversation search: failed:', err));
      break;
    }

    case 'resumeConversation': {
      if (!runtime || !ctx.ptyManager || !conversationProvider) break;
      // The CLI whose conversation list it is resumes it.
      void resumeInDirectory(
        { ...launchDepsFor(ctx, runtime, ctx.ptyManager), provider: conversationProvider },
        {
          sessionId: msg.sessionId,
          directoryPath: msg.directoryPath,
        },
      )
        .then((outcome) => answerRejected(outcome, send))
        .catch((err: unknown) => console.error('[Pixel Agents] Resume failed:', err));
      break;
    }

    case 'closeAgent': {
      // A Worktree agent with uncommitted files is asked about first
      // (handleCloseAgent), and closed by the answer's closeAgent.
      if (!runtime) break;
      void handleCloseAgent(store, msg, send, (id) =>
        closeStandaloneAgent(ctx.ptyManager, runtime, id),
      ).catch((err: unknown) => console.error('[Pixel Agents] Close failed:', err));
      break;
    }

    case 'openPcShell':
    case 'closePcShell':
      // A PC's shell: privileged (past the gate above), and only where this
      // office opens them over /ws (the registry refuses without terminals).
      if (ctx.pcShellControl) handlePcShellMessage(ctx.pcShellControl, msg, (m) => send({ ...m }));
      break;

    case 'requestWorktrees':
      void handleRequestWorktrees(store, msg, send);
      break;

    case 'requestWorktreeOptions':
      void handleRequestWorktreeOptions(
        msg.directoryPath,
        launchDirectoryFor(ctx, msg.directoryPath as string | undefined),
        send,
      );
      break;

    case 'decideWorktree':
      void handleDecideWorktree(store, msg, send);
      break;

    case 'requestDiagnostics':
      // Point-to-point reply to the requesting socket (NOT a broadcast).
      send({ type: 'agentDiagnostics', agents: buildAgentDiagnostics(store) });
      break;

    case 'saveLayout':
      if (msg.layout) {
        // A /ws client's save: the VS Code panel learns of it through its layout
        // watcher (the standalone server has none), so don't silence it.
        writeLayoutToFile(msg.layout as Record<string, unknown>, { reportToWatchers: true });
        // An editor save over an agent's edit takes away what its undo would restore.
        ctx.officeMcp?.layoutSaved();
      }
      break;

    case 'layoutEditing':
    case 'undoAgentLayoutEdit':
    case 'layoutPicture':
    case 'charactersEditing':
    case 'undoAgentCharacterEdit':
    case 'officeMcpConsentResponse':
    case 'setOfficeMcpEnabled':
    case 'setOfficeMcpToolGroup':
    case 'setAllOfficeMcpToolGroups':
    case 'setOfficeMcpTool':
    case 'startTutorial':
    case 'skipTutorialQuest':
    case 'quitTutorial':
      // The Pixel Office MCP's consent, its switches, the editing lock and undo,
      // and the tutorial that runs on it.
      ctx.officeMcp?.handleMessage(msg, ctx.client, (m) => send({ ...m }));
      break;

    case 'saveCharacterProfiles':
      // Shared with the VS Code adapter. A save that lands is broadcast to every office
      // (each draws agents from the profiles); a refused one is answered to this client.
      handleCharacterProfilesClientMessage(msg, {
        broadcast: (message) => store.broadcast(message),
        reply: send,
        store,
        sharedRefsChanged: () => {
          for (const m of sharedCharacterRefsMessages(ctx)) store.broadcast(m);
        },
      });
      // A Save over an agent's Character edit takes away what its undo would restore.
      ctx.officeMcp?.charactersChanged();
      break;

    case 'saveAgentSeats':
      if (msg.seats) {
        const seats = msg.seats as Record<
          string,
          { palette?: number; repeat?: number; seatId?: string }
        >;
        // The server owns an agent's look: it picks one when the agent is
        // created (random pick, roster or Directory pick, a teammate inherits its lead's).
        // A seat save only fills in a look the agent doesn't have yet — a
        // reconnecting browser saves back the looks it had before, and those
        // must not overwrite the server's. Validate ranges to keep a remote
        // client (or a hand-edited payload) from storing out-of-range values
        // that would render as a glitch. Palette ceiling is dynamic: the
        // character profiles plus any char_N.png from external asset dirs.
        const paletteCount = getPaletteCount();
        for (const [idStr, meta] of Object.entries(seats)) {
          const id = Number(idStr);
          const agent = store.get(id);
          if (agent && agent.palette === undefined) {
            if (
              meta.palette !== undefined &&
              Number.isInteger(meta.palette) &&
              meta.palette >= 0 &&
              meta.palette < paletteCount
            ) {
              agent.palette = meta.palette;
            }
            if (
              meta.repeat !== undefined &&
              Number.isInteger(meta.repeat) &&
              meta.repeat >= 0 &&
              meta.repeat <= MAX_CHARACTER_REPEAT
            ) {
              agent.repeat = meta.repeat;
            }
          }
        }
        adapter?.saveSeats(seats);
        // Kept per session, so a resumed conversation comes back as it was.
        recordConversationLooks(store, seats);
      }
      break;

    case 'setSoundEnabled':
    case 'setSound':
      // Every office plays what its own Settings shows, so every office hears of it.
      handleSoundMessage(
        msg as unknown as SetSoundEnabled | SetSound,
        adapter,
        (m) => store.broadcast({ ...m }),
        (m) => send({ ...m }),
      );
      break;

    case 'setLastSeenVersion':
      adapter?.setSetting(KEY_LAST_SEEN_VERSION, msg.version as string);
      break;

    case 'setAgentLabel':
      setAgentLabel(adapter, msg.agentLabel, {
        broadcast: (m) => store.broadcast({ ...m }),
        reply: (m) => send({ ...m }),
      });
      break;

    case 'setGhostHeadlessAgents':
      adapter?.setSetting(KEY_GHOST_HEADLESS_AGENTS, msg.enabled);
      break;

    case 'setWatchAllSessions': {
      const enabled = msg.enabled as boolean;
      adapter?.setSetting(KEY_WATCH_ALL_SESSIONS, enabled);
      if (runtime) runtime.watchAllSessions.current = enabled;
      break;
    }

    case 'setHooksEnabled': {
      const enabled = msg.enabled as boolean;
      // The provider id is echoed by the client, never originated: an unknown
      // id names nothing to install into, so it is dropped like a junk choice.
      const provider = hookProviderById(msg.providerId);
      if (!provider) break;
      void applyHooksPreference(ctx, send, provider, enabled);
      break;
    }

    case 'setUsageBridgeEnabled': {
      // Usage Bars: install (the confirmed disclosure is the consent) or
      // restore the user's status line. Every office hears the outcome.
      const provider = hookProviderById(msg.providerId);
      if (!provider?.usageBridge || typeof msg.enabled !== 'boolean') break;
      void applyUsageBridgeChoice(provider, ctx.packageRoot, msg.enabled).then((status) => {
        if (status.error) send({ ...status });
        else store.broadcast({ ...status });
      });
      break;
    }

    case 'requestCliSignInStatus':
    case 'startCliSignIn':
    case 'submitCliSignInCode':
      // The Intro's sign-in step. Shared with the VS Code adapter; a sign-in
      // belongs to the connection that started it, so it needs a connection.
      if (ctx.client) cliSignIns.handle(msg, ctx.client, (m) => send({ ...m }));
      break;

    case 'replayIntro':
      // The Intro's asks again, to this office alone. Shared with the VS Code adapter.
      replayIntroAsks(hookProviders, ctx.officeMcp, send);
      break;

    case 'hooksConsentResponse': {
      // Fail-closed on the provider exactly like on the choice: an id naming
      // no registered provider writes nothing.
      const provider = hookProviderById(msg.providerId);
      if (!provider) break;
      void applyConsentChoice(
        provider.id,
        msg.choice,
        standaloneConsentEffects(ctx, send, provider),
      );
      break;
    }

    case 'addExternalAssetDirectory': {
      const newPath = msg.path as string | undefined;
      if (!newPath) break;
      const cfg = readConfig();
      if (!cfg.externalAssetDirectories.includes(newPath)) {
        cfg.externalAssetDirectories.push(newPath);
        writeConfig(cfg);
      }
      send({ type: 'externalAssetDirectoriesUpdated', dirs: cfg.externalAssetDirectories });
      void ctx.onReloadAssets?.(send);
      break;
    }

    case 'removeExternalAssetDirectory': {
      const removePath = msg.path as string | undefined;
      if (!removePath) break;
      const cfg = readConfig();
      cfg.externalAssetDirectories = cfg.externalAssetDirectories.filter((d) => d !== removePath);
      writeConfig(cfg);
      send({ type: 'externalAssetDirectoriesUpdated', dirs: cfg.externalAssetDirectories });
      void ctx.onReloadAssets?.(send);
      break;
    }

    case 'saveCardOrder': {
      // Agents' cards and PC shells' cards share the one order.
      const loaded = saveCardOrder(
        adapter,
        msg.order,
        (id) => store.has(id) || ctx.pcShells?.has(id) === true,
      );
      // Every open office follows the reorder, the sender's included.
      if (loaded) store.broadcast(loaded);
      break;
    }

    case 'saveAreaMappings': {
      const rawMappings = msg.mappings;
      if (!rawMappings || typeof rawMappings !== 'object') {
        break;
      }
      const cfg = readConfig();
      cfg.standalone.areaMappings = rawMappings as Record<string, string[]>;
      writeConfig(cfg);
      // Mappings an agent's edit wrote, changed by hand: its undo no longer applies.
      ctx.officeMcp?.layoutSaved();
      break;
    }

    case 'setShowAreas': {
      const enabled = msg.enabled as boolean;
      adapter?.setSetting(KEY_SHOW_AREAS, enabled);
      break;
    }

    case 'setPermissionMode': {
      // Only a mode the launching provider offers (no auto for a CLI without one).
      if (!adapter || !offeredPermissionModes(claudeProvider).includes(msg.mode as PermissionMode))
        break;
      adapter.setSetting(KEY_PERMISSION_MODE, msg.mode);
      // Every launch reads the persisted mode, so every office must show it:
      // a second tab still reading "ask" would launch in skip regardless.
      // Published as read back, so a failed write shows the truth, not the ask.
      store.broadcast({ type: 'permissionModeUpdated', mode: permissionModeOf(adapter) });
      break;
    }

    case 'setShowHostDirectories': {
      if (typeof msg.enabled !== 'boolean' || !adapter) break;
      adapter.setSetting(KEY_SHOW_HOST_DIRECTORIES, msg.enabled);
      // The list is what changed, so every office gets it again -- the same
      // signal a Directory mutation sends.
      store.broadcast(directoriesMessage(ctx));
      break;
    }

    case 'setUploadDirectory': {
      const stored = parseUploadDirectory(msg.path);
      if (stored !== null && adapter) adapter.setSetting(KEY_UPLOAD_DIRECTORY, stored);
      // The field shows the folder as it now stands: the new one resolved, the
      // default after a reset, the old one when the path was refused.
      send(settingsSnapshot(adapter));
      break;
    }

    case 'saveDirectory':
    case 'removeDirectory':
    case 'requestDirectorySuggestions':
      // Shared with the VS Code adapter: same validation, same union, same
      // machine-wide config. Success rebroadcasts to every connected office
      // (store.broadcast fans out to all sockets); a rejection — and the
      // suggestion list — answers only the client that asked.
      handleDirectoryClientMessage(msg, {
        hostDirectories: () => shownHostDirectoriesFor(ctx),
        broadcast: (message) => store.broadcast(message),
        reply: send,
        suggestions: () =>
          collectDirectorySuggestions(claudeProvider, shownHostDirectoriesFor(ctx)),
        // A Directory's default characters an agent's Character edit wrote, changed by hand.
        changed: () => ctx.officeMcp?.charactersChanged(),
      });
      break;

    default:
      // focusAgent is handled entirely client-side in standalone (it focuses the
      // drawer tab, which the server has no say in). exportLayout / importLayout
      // still require IDE-specific handling.
      break;
  }
}

/**
 * Run the install/uninstall side effect, then persist the provider's preference — only after it settled and only when
 * the on-disk result agrees. Writing it first strands the user when an uninstall fails: entries keep firing while the
 * persisted hooks-off makes the next startup skip the gate entirely. Shared by the Settings toggle and the consent
 * dialog's Install (both are grants). Never rejects — it is fire-and-forget and bound by the ConsentEffects contract,
 * so a failure surfaces on the console here or nowhere.
 */
async function applyHooksPreference(
  ctx: ClientMessageContext,
  send: WsSend,
  provider: HookProvider,
  enabled: boolean,
): Promise<void> {
  try {
    await ctx.onSetHooksEnabled?.(provider.id, enabled);
    const installed = await provider.areHooksInstalled();
    if (installed === enabled) {
      setHooksEnabled(provider.id, enabled);
      // The runtime's single hooksEnabled ref gates the CLAUDE scanners; it
      // follows only the Claude provider until the scanners grow per-provider
      // awareness alongside the Settings UI.
      if (ctx.runtime && provider.id === claudeProvider.id) {
        ctx.runtime.hooksEnabled.current = enabled;
      }
    }
    // Always report the ACTUAL install state — the toggle expresses intent,
    // not outcome (the installer refuses to touch an unparseable file).
    send({ ...hooksStatusMessage(provider, installed) });
  } catch (err) {
    console.error('[Pixel Agents] Applying the hooks preference failed:', err);
  }
}

/**
 * This surface's half of carrying out a consent answer for one provider. The choice→action rule and the write order
 * live in the shared consent modules; only these effects are standalone-specific (console, socket), each bound to the
 * one provider being answered.
 */
function standaloneConsentEffects(
  ctx: ClientMessageContext,
  send: WsSend,
  provider: HookProvider,
): ConsentEffects {
  return {
    setHooksEnabled: (enabled) => applyHooksPreference(ctx, send, provider, enabled),
    uninstallHooks: async () => {
      // The same side effect the toggle runs, minus the preference write. The
      // catch keeps the never-reject contract true by construction — the host
      // callback's own contract is unstated.
      try {
        await ctx.onSetHooksEnabled?.(provider.id, false);
      } catch (err) {
        console.error('[Pixel Agents] Hook uninstall failed:', err);
      }
    },
    areHooksInstalled: () => provider.areHooksInstalled(),
    syncHooksPreferenceOff: () => {
      // Durable writes are the executor's own atomic recordHooksDecline; this
      // only mirrors the live runtime ref the CLAUDE scanners read, so another
      // provider's answer can never flip Claude's fallback behavior.
      if (ctx.runtime && provider.id === claudeProvider.id) {
        ctx.runtime.hooksEnabled.current = false;
      }
    },
    reportHooksStatus: async () => {
      try {
        send({ ...hooksStatusMessage(provider, await provider.areHooksInstalled()) });
      } catch {
        // Never let a status broadcast mask the error already surfaced.
      }
    },
  };
}

function handleWebviewReady(send: WsSend, ctx: ClientMessageContext): void {
  const { store, runtime, cache } = ctx;
  const adapter = store.getAdapter();

  // 0. Access, first: a read-only office hides every control that would send
  // a change (all refused by refuseReadOnly), so it must know before it draws
  // them.
  send({ type: 'officeAccess', readOnly: ctx.privileged !== true });

  // 1. Provider capabilities (must arrive before any agent messages)
  send({
    type: 'providerCapabilities',
    readingTools: [...claudeProvider.readingTools],
    subagentToolNames: [...claudeProvider.subagentToolNames],
  });

  // 1b. Terminal availability. Gates the whole terminal UI (the + Agent button
  // and the drawer), so it must land before the client can act on agents.
  // Absent ptyManager = VS Code embedded mode, which owns its own terminals and
  // must not be told the standalone terminal is unavailable.
  // Availability is per CONNECTION, not per server: an untokened client is told
  // the terminal is unavailable (with the reason) because launchAgent and the
  // terminal socket would refuse it anyway -- better a disabled button that
  // says why than one that silently does nothing.
  if (ctx.ptyManager) {
    const privileged = ctx.privileged === true;
    send({
      type: 'terminalAvailability',
      available: privileged && ctx.ptyManager.isAvailable(),
      reason:
        ctx.ptyManager.unavailableReason() ??
        (privileged ? undefined : TERMINAL_REQUIRES_TOKEN_REASON),
    });
  }

  // 2. Character profiles (the cast agents are drawn from), then the assets
  //    (from server cache, loaded at startup via pngjs)
  send(characterProfilesLoadedMessage());
  send(recentCharactersMessage());
  if (cache) {
    send({ type: 'characterSpritesLoaded', characters: cache.characters.characters });
    if (cache.pets) {
      send({
        type: 'petSpritesLoaded',
        pets: cache.pets.pets,
        petNames: cache.pets.manifests.map((m) => m.name),
      });
    }
    if (cache.floorTiles) {
      send({ type: 'floorTilesLoaded', sprites: cache.floorTiles });
    }
    if (cache.wallTiles) {
      send({ type: 'wallTilesLoaded', sets: cache.wallTiles });
    }
    if (cache.carpetTiles) {
      send({ type: 'carpetTilesLoaded', sets: cache.carpetTiles });
    }
    if (cache.furniture) {
      send({
        type: 'furnitureAssetsLoaded',
        catalog: cache.furniture.catalog,
        sprites: Object.fromEntries(cache.furniture.sprites),
      });
    }
  }

  // 3. Layout is sent AFTER existingAgents — see step 7 below. The webview
  // buffers agents from existingAgents and only materializes them on the next
  // layoutLoaded (useExtensionMessages.ts: "Buffer agents — they'll be added
  // in layoutLoaded"), so layout-first would leave a client that connects
  // after agent creation with no characters.

  // 4. Settings (from adapter, with sensible defaults when adapter is absent)
  const cfg = readConfig();
  const settings = settingsSnapshot(adapter);
  const { watchAllSessions, hooksEnabled } = settings;
  send(settings);

  // 4a. Actual install state, distinct from the hooksEnabled preference —
  // hooksEnabled defaults true while first-run consent is still pending. The
  // provider checks are async, so these land as follow-ups right after the
  // synchronous handshake; the webview's default (not installed) is the safe
  // assumption until each arrives. One status + at most one ask PER PROVIDER.
  const hookAsks: Array<Promise<void>> = [];
  for (const provider of hookProviders) {
    // One provider's unreadable settings file must degrade to
    // installed=false (matching the executor's fail-closed read: no choice
    // ever uninstalls on a guess) rather than surface as an unhandled
    // rejection that can take the process down — and must never block the
    // other providers' statuses.
    const ask = provider
      .areHooksInstalled()
      .catch((err: unknown) => {
        console.error(`[Pixel Agents] hooks status check failed for provider ${provider.id}:`, err);
        return false;
      })
      .then((installed) => {
        send({ ...hooksStatusMessage(provider, installed) });
        // 4a-bis. First-run consent, asked in the app: this connect is the moment the user can be asked, so the ask
        // rides the handshake and consentGate owns every condition (VS Code calls the same function). The record is
        // re-read here rather than taken from startup — another tab may have answered while this one loaded.
        // Dismissing sends nothing, so the ask returns on the next connect: fail-closed, never nagging in-session.
        const request = hooksConsentRequest(
          {
            installed,
            hooksEnabled: getHooksEnabled(provider.id),
            consentAnswered: getHooksConsent(provider.id) !== 'unanswered',
            privileged: ctx.privileged === true,
          },
          provider,
        );
        if (request) send({ ...request }); // spread: WsSend takes an index-signature shape
      });
    hookAsks.push(ask);
  }

  // 4a-ter. The Pixel Office MCP: its settings, and its Intro step while
  // unanswered — privileged clients only, and the ask strictly AFTER the hooks
  // asks, so an office asked both opens the full tour with this step after
  // the hooks one (an office asked only this shows the step alone).
  // What the editor's "Undo <agent>'s edit" would revert comes with it.
  if (ctx.privileged) {
    ctx.officeMcp?.handshake((m) => send({ ...m }), Promise.allSettled(hookAsks));
  }

  // 4a-quater. Usage bars: the operator's account usage, privileged clients only.
  if (ctx.privileged) {
    for (const message of usageSnapshotMessages()) send({ ...message });
  }

  // 4a-quinquies. The Worktrees we made, privileged clients only: one waiting on
  // a decision opens its dialog in this office too. Async (git reads); lands
  // as a follow-up to the handshake.
  if (ctx.privileged) sendWorktreesSnapshot(store, send);

  // 4b. Directory→Area mappings (must arrive before existingAgents so the
  // webview seat-preference logic has the dict when characters are created).
  send({
    type: 'areaMappingsLoaded',
    mappings: cfg.standalone.areaMappings ?? {},
  });

  // 4c. Directories: the user-defined ones from the shared config merged with
  // standalone's native context, the directory the server was started from —
  // one read-only host entry, the counterpart of VS Code contributing its
  // workspace folders. Gated on ptyManager for the same reason
  // terminalAvailability is: no ptyManager means VS Code embedded mode, whose
  // adapter contributes its own Directories.
  if (ctx.ptyManager) {
    send(directoriesMessage(ctx));
  }

  // Sync runtime refs with the persisted settings so scanners behave correctly
  // from the first tick after a server restart.
  if (runtime) {
    runtime.watchAllSessions.current = watchAllSessions;
    runtime.hooksEnabled.current = hooksEnabled;
  }

  // 5. Restore persisted external agents (standalone only; VS Code handles its own restore)
  runtime?.restoreExternalAgents();

  // 6. Existing agents (either just restored, or from VS Code adapter if present)
  const agentIds: number[] = [];
  const directoryNames: Record<number, string> = {};
  const externalAgents: Record<number, boolean> = {};
  const persistedSeats = adapter?.loadSeats() ?? {};
  const agentMeta: Record<number, { palette?: number; repeat?: number; seatId?: string }> = {};
  for (const [id, agent] of store) {
    agentIds.push(id);
    if (agent.directoryName) {
      directoryNames[id] = agent.directoryName;
    }
    if (agent.isExternal) {
      externalAgents[id] = true;
    }
    const persisted = persistedSeats[String(id)];
    agentMeta[id] = {
      palette: agent.palette,
      repeat: agent.repeat,
      seatId: persisted?.seatId,
    };
  }
  // Before the agents, so their cards appear in order rather than reshuffle.
  send(cardOrderMessage(adapter));
  send({
    type: 'existingAgents',
    agents: agentIds,
    agentMeta,
    directoryNames,
    externalAgents,
    worktrees: existingAgentWorktrees(store),
    nicknames: existingAgentNicknames(store),
  });

  // 6b. The live PC shells, privileged offices only: a view-only office sees
  // the agents, never the operator's shells (no card, no Directory). Every
  // office is told which pieces are in use: the PC lit, its label "Busy".
  if (ctx.pcShells) {
    if (ctx.privileged) send({ ...ctx.pcShells.message() });
    send({ ...ctx.pcShells.inUseMessage() });
  }

  // 7. Layout last (see step 3): flushes the webview's buffered existingAgents
  // into characters once seats are rebuilt.
  const savedLayout = readLayoutFromFile();
  send({ type: 'layoutLoaded', layout: savedLayout ?? cache?.defaultLayout ?? null });

  // 8. Agent state, AFTER layoutLoaded -- the characters they target only
  // exist once the layout flush creates them. Without this a reconnecting
  // client shows bare characters until each agent takes another turn.
  resendAgentActivity(send, store);
  // 8b. Visits, after the activity a reconnect replays (visits.ts).
  for (const message of visitSnapshot(store)) send({ ...message });

  // 9. Re-announce live terminals AFTER existingAgents, so a browser that
  // reloaded (or a second tab) rebuilds its drawer tabs. The PTY outlives the
  // socket, so these sessions are still attachable and their scrollback replays
  // on connect. Privileged connections only: an untokened client was told the
  // terminal is unavailable and could not attach anyway.
  if (ctx.ptyManager && ctx.privileged) {
    for (const id of agentIds) {
      if (ctx.ptyManager.has(id)) {
        send({ type: 'terminalSessionOpened', agentId: id });
      }
    }
  }
}

/**
 * The settingsLoaded snapshot: sent on connect, and re-sent to a read-only
 * client whose setting change was refused (refuseReadOnly), so its optimistic
 * toggle snaps back to the truth.
 */
function settingsSnapshot(adapter: StateAdapter | undefined) {
  return {
    type: 'settingsLoaded',
    ...soundSettingsOf(adapter),
    lastSeenVersion: adapter?.getSetting(KEY_LAST_SEEN_VERSION, '') ?? '',
    extensionVersion: process.env.PIXEL_AGENTS_VERSION ?? '',
    watchAllSessions: adapter?.getSetting(KEY_WATCH_ALL_SESSIONS, false) ?? false,
    agentLabel: storedAgentLabel(adapter),
    ghostHeadlessAgents: adapter?.getSetting(KEY_GHOST_HEADLESS_AGENTS, false) ?? false,
    // A single boolean carrying the CLAUDE provider's preference until the
    // Settings UI grows a per-provider list -- its sole webview reader is the
    // hooks tooltip gate.
    hooksEnabled: getHooksEnabled(claudeProvider.id),
    externalAssetDirectories: readConfig().externalAssetDirectories,
    showAreas: adapter?.getSetting(KEY_SHOW_AREAS, false) ?? false,
    permissionMode: permissionModeOf(adapter),
    offeredPermissionModes: offeredPermissionModes(claudeProvider),
    showHostDirectories: adapter?.getSetting(KEY_SHOW_HOST_DIRECTORIES, false) ?? false,
    uploadDirectory: uploadDirectoryOf(adapter),
  } as const;
}

/** Where files sent to a terminal are saved on this host, absolute: the
 *  user's setting, else our own uploads folder (terminal/fileUploads.ts). */
export function uploadDirectoryOf(adapter: StateAdapter | undefined): string {
  return resolveUploadDirectory(adapter?.getSetting(KEY_UPLOAD_DIRECTORY, '') ?? '');
}

/** Message types already reported as refused, so a read-only client that keeps
 *  sending (seat saves, layout saves) logs once per type, not per message. */
const reportedRefusals = new Set<string>();

/**
 * Drop a message from a read-only (unprivileged) client. Where the UI changes
 * optimistically before the server answers, the refused client is re-sent the
 * real state so the control snaps back instead of showing a change that was
 * never made -- the same "answer with the truth" rule as a failed hooks install.
 */
function refuseReadOnly(
  msg: Record<string, unknown>,
  send: WsSend,
  ctx: ClientMessageContext,
): void {
  const type = String(msg.type);
  if (!reportedRefusals.has(type)) {
    reportedRefusals.add(type);
    console.warn(
      `[Pixel Agents] Ignoring ${type} from a read-only client. Changes need the tokened URL the CLI printed (at localhost or an --allowed-host name).`,
    );
  }
  switch (msg.type) {
    case 'setHooksEnabled': {
      const provider = hookProviderById(msg.providerId);
      if (!provider) return;
      void provider
        .areHooksInstalled()
        .then((installed) => send({ ...hooksStatusMessage(provider, installed) }));
      return;
    }
    case 'setSoundEnabled':
    case 'setSound':
    case 'setAgentLabel':
    case 'setGhostHeadlessAgents':
    case 'setWatchAllSessions':
    case 'setShowAreas':
    case 'setPermissionMode':
    case 'setShowHostDirectories':
    case 'setUploadDirectory':
      send(settingsSnapshot(ctx.store.getAdapter()));
      return;
    case 'addExternalAssetDirectory':
    case 'removeExternalAssetDirectory':
      send({
        type: 'externalAssetDirectoriesUpdated',
        dirs: readConfig().externalAssetDirectories,
      });
      return;
    case 'saveCardOrder':
      // The bar showed the reorder already: put it back.
      send(cardOrderMessage(ctx.store.getAdapter()));
      return;
    case 'saveAreaMappings':
      send({ type: 'areaMappingsLoaded', mappings: readConfig().standalone.areaMappings ?? {} });
      return;
    case 'saveCharacterProfiles':
      // Answered like any refused save, so the editor drops the edit instead of keeping it.
      send(refusedSaveAnswer(msg));
      return;
  }
}
