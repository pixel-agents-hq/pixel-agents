import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

import type { StateAdapter } from '../../core/src/adapter.js';
import { isRecord } from '../../core/src/isRecord.js';
import type { Directory } from '../../core/src/messages.js';
import { rosterPick } from '../../core/src/paletteUtils.js';
import {
  DEFAULT_PERMISSION_MODE,
  isPermissionMode,
  launchPermissions,
  offeredPermissionModes,
  type PermissionMode,
} from '../../core/src/permissionMode.js';
import type { HookProvider } from '../../core/src/provider.js';
import { buildAgentDiagnostics } from '../../server/src/agentDiagnostics.js';
import { setAgentLabel, storedAgentLabel } from '../../server/src/agentLabels.js';
import { agentCreatedMessage } from '../../server/src/agentMessages.js';
import { AgentRuntime } from '../../server/src/agentRuntime.js';
import { AgentStateStore } from '../../server/src/agentStateStore.js';
import type {
  LoadedAssets,
  LoadedCharacterSprites,
  LoadedPetSprites,
} from '../../server/src/assetLoader.js';
import {
  loadCarpetTiles,
  loadDefaultLayout,
  loadFloorTiles,
  loadWallTiles,
  sendAssetsToWebview,
  sendCarpetTilesToWebview,
  sendCharacterSpritesToWebview,
  sendFloorTilesToWebview,
  sendPetSpritesToWebview,
  sendWallTilesToWebview,
} from '../../server/src/assetLoader.js';
import {
  loadAllFurniture,
  loadAllPets,
  loadExternalCharacters,
} from '../../server/src/assetReload.js';
import { cardOrderMessage, saveCardOrder } from '../../server/src/cardOrder.js';
import {
  characterProfilesLoadedMessage,
  handleCharacterProfilesClientMessage,
  watchCharacterProfiles,
} from '../../server/src/characterProfilesPersistence.js';
import { cliSignIns, isCliSignInMessage } from '../../server/src/cliSignIn.js';
import {
  getHooksConsent,
  getHooksEnabled,
  grantHooksConsent,
  readConfig,
  setHooksEnabled as persistHooksEnabled,
  writeConfig,
} from '../../server/src/configPersistence.js';
import {
  directoryAt,
  handleDirectoryClientMessage,
  type HostDirectoryEntry,
  listDirectories,
  listDirectoryLocations,
} from '../../server/src/directories.js';
import { collectDirectorySuggestions } from '../../server/src/directorySuggestions.js';
import { setDirectoryNameResolver, setTerminalAdapter } from '../../server/src/fileWatcher.js';
import type { JsonFileWatcher } from '../../server/src/jsonFileWatcher.js';
import {
  readLayoutFromFile,
  watchLayoutFile,
  writeLayoutToFile,
} from '../../server/src/layoutPersistence.js';
import type { OfficeMcpFeature } from '../../server/src/mcp/composeOfficeMcp.js';
import type { OfficePlaceFacts } from '../../server/src/officeFacts.js';
import { getPaletteCount } from '../../server/src/paletteAssigner.js';
import { PathSet } from '../../server/src/pathKey.js';
import { handlePcShellMessage } from '../../server/src/pcShells.js';
import type { ConsentEffects } from '../../server/src/providers/hook/consentExecutor.js';
import { applyConsentChoice } from '../../server/src/providers/hook/consentExecutor.js';
import {
  hooksConsentRequest,
  hooksStatusMessage,
  replayIntroAsks,
} from '../../server/src/providers/hook/consentGate.js';
import {
  claudeProvider,
  copyHookScript,
  hookProviderById,
  hookProviders,
} from '../../server/src/providers/index.js';
import { recentCharactersMessage, recordCharacterUse } from '../../server/src/recentCharacters.js';
import { PixelAgentsServer } from '../../server/src/server.js';
import { handleSoundMessage, soundSettingsOf } from '../../server/src/soundMessages.js';
import { applyUsageBridgeChoice, usageSnapshotMessages } from '../../server/src/usageLimits.js';
import {
  invalidateAttributionDirectories,
  setAttributionDirectories,
} from '../../server/src/worktreeAttribution.js';
import type { WorktreeTerminalLaunch } from '../../server/src/worktreeLaunch.js';
import { retireWorktreesLeftBy } from '../../server/src/worktreeLeave.js';
import {
  getProjectDirPath,
  launchNewTerminal,
  type LaunchTerminalOptions,
  restoreAgents,
  sendCurrentAgentStatuses,
  sendExistingAgents,
  sendLayout,
} from './agentManager.js';
import {
  CONFIG_KEY_AUTO_SHOW_PANEL,
  CONFIG_KEY_AUTO_SPAWN_AGENT,
  GLOBAL_KEY_GHOST_HEADLESS_AGENTS,
  GLOBAL_KEY_LAST_SEEN_VERSION,
  GLOBAL_KEY_PERMISSION_MODE,
  GLOBAL_KEY_SHOW_AREAS,
  GLOBAL_KEY_SHOW_HOST_DIRECTORIES,
  GLOBAL_KEY_WATCH_ALL_SESSIONS,
  LAYOUT_REVISION_KEY,
} from './constants.js';
import { workspaceDirectories } from './hostDirectories.js';
import { createVscodeOfficeMcp, type VscodeOfficeAssets } from './vscodeOfficeMcp.js';
import { VscodePcShells } from './vscodePcShells.js';
import { VscodeTerminalAdapter } from './vscodeTerminalAdapter.js';
import { VscodeWorktrees } from './vscodeWorktrees.js';

/**
 * The Directory a launch request names: the one at its `directoryPath`,
 * matched against every workspace folder (shown or not) and the user's
 * entries; none for no path (the workspace fallback, named by the multi-root
 * rule) or a path that is no Directory. launchNewTerminal gets it explicitly,
 * beside the folder to run in, and never re-derives it from that folder.
 */
function launchDirectoryFor(directoryPath: unknown): Directory | undefined {
  if (typeof directoryPath !== 'string' || directoryPath === '') return undefined;
  return directoryAt(directoryPath, workspaceDirectories());
}

/** Cap on the pending-broadcast queue. If we exceed this, something has gone
 *  wrong (webviewReady never arriving) — log and drop the oldest. */
const MAX_PENDING_BROADCASTS = 1_000;

export class PixelAgentsViewProvider implements vscode.WebviewViewProvider {
  store = new AgentStateStore();
  webviewView: vscode.WebviewView | undefined;

  // Webview iframe takes ~hundreds of ms to load the React app and attach
  // message handlers. Broadcasts that fire in this window are otherwise lost
  // (webview.postMessage delivers to a window without an active listener).
  // Buffer them here and flush on `webviewReady`. Without this, on slow CI
  // runners hook events that arrive during iframe init (mock-claude scenarios
  // start writing within ~3 s of agent spawn) silently never reach the UI.
  private isWebviewReady = false;
  private pendingBroadcasts: Array<Record<string, unknown>> = [];

  // The window's terminal listeners (focus selects an agent, a close removes
  // it): registered on the first resolveWebviewView, once for the provider's
  // lifetime — the view is resolved again each time it is shown.
  private terminalListeners: vscode.Disposable[] | null = null;

  // Shared agent lifecycle core (timer Maps, scanners, hook handler, dismissal tracker)
  private runtime: AgentRuntime;

  // Global session scanning dismissal tracking
  private globalDismissedFiles = new Set<string>();

  // Bundled default layout (loaded from assets/default-layout.json)
  defaultLayout: Record<string, unknown> | null = null;

  // Root path of bundled assets (set once on first load)
  private assetsRoot: string | null = null;

  // Cross-window layout sync
  layoutWatcher: JsonFileWatcher | null = null;
  private characterProfilesWatcher: { dispose(): void }; // characters.json, shared cross-process

  // Pixel Agents Server (hook event reception)
  private pixelAgentsServer: PixelAgentsServer | null = null;
  private adapter: StateAdapter;

  // Auto-spawn guard: ensures the startup spawn fires at most once per VS Code
  // session, even though webviewReady fires on every panel focus.
  private autoSpawnAttempted = false;

  // Worktrees: held, swept, their messages answered, launches prepared.
  private readonly worktrees: VscodeWorktrees;

  // The Pixel Office MCP: served at the embedded server's /mcp, given to this
  // window's launches once the user consents (vscodeOfficeMcp.ts).
  private readonly mcp: OfficeMcpFeature;
  // What the office's assets are, once the handshake loaded them (its tools read them).
  private officeAssets: VscodeOfficeAssets | null = null;
  // This webview as the editing locks (layout, characters) know it: a fresh one per iframe.
  private editingClient: object = {};
  // PC shells: a PC's integrated terminal, tracked until it closes (vscodePcShells.ts).
  private readonly pcShells: VscodePcShells;

  constructor(
    private readonly context: vscode.ExtensionContext,
    adapter: StateAdapter,
  ) {
    this.adapter = adapter;
    this.store.setAdapter(this.adapter);
    // Before any agent is added: this window holds its agents' Worktrees.
    this.worktrees = new VscodeWorktrees(this.store, (m) => this.sendOrBuffer(m));
    // Through the store: the panel hears it there, and so do the embedded
    // server's /ws clients.
    this.characterProfilesWatcher = watchCharacterProfiles((m) => {
      this.store.broadcast(m);
      // The roster changed on disk: an agent's Character edit may no longer be undoable.
      this.mcp.charactersChanged();
    }, this.store);
    // Workspace folders are this host's Directory contribution, so a folder
    // added to or removed from the workspace changes the union the drawer
    // shows. Registered once here (not per resolveWebviewView) and buffered
    // when no webview is attached, so the next open sees the current list.
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.sendDirectories()),
    );
    this.store.on('agentAdded', (id, agent) => {
      this.sendOrBuffer(agentCreatedMessage(id, agent));
    });
    this.store.on('agentRemoved', (id) => {
      this.sendOrBuffer({ type: 'agentClosed', id });
    });
    this.store.on('broadcast', (message) => {
      this.sendOrBuffer(message);
    });

    const terminalAdapter = new VscodeTerminalAdapter();
    setTerminalAdapter(terminalAdapter);
    // The window's layout and places, read alike by the MCP and the PC shells.
    const places: OfficePlaceFacts = {
      layout: () => readLayoutFromFile() ?? this.defaultLayout,
      catalog: () => this.officeAssets?.catalog ?? [],
      directories: () => listDirectoryLocations(this.hostDirectories()),
      readAreaMappings: () => readConfig().vscode.areaMappings ?? {},
    };
    this.pcShells = new VscodePcShells({
      terminals: terminalAdapter,
      facts: places,
      // The Directories the office is shown: a hidden workspace folder isn't
      // offered (it is still the fallback, as the first workspace folder).
      directories: () => listDirectoryLocations(this.shownHostDirectories()),
      // Through the store: the panel and the embedded server's /ws clients alike.
      broadcast: (m) => this.store.broadcast({ ...m }),
      workspaceFolders: () => workspaceDirectories(),
    });
    this.mcp = createVscodeOfficeMcp({
      store: this.store,
      sendText: (terminal, text) => terminalAdapter.sendText(terminal, text),
      places,
      assets: () => this.officeAssets,
      characterRefsChanged: () => {
        this.sendDirectories();
        this.sendOrBuffer(recentCharactersMessage());
      },
      tutorial: {
        // The Guide launches into the first workspace folder (else home), like a
        // drawer launch with no Directory.
        where: () => ({ ok: true, directoryName: workspaceDirectories()[0]?.name ?? null }),
        launch: async (request) => {
          const first = workspaceDirectories()[0];
          const id = await this.launchTerminal({
            directory: first ? launchDirectoryFor(first.path) : undefined,
            palette: rosterPick(request.palette, getPaletteCount()),
            // The Guide runs in auto whatever the office's mode (the tutorial's
            // ask promises the CLI still asks).
            ...launchPermissions(claudeProvider, 'auto'),
            model: claudeProvider.mostCapableModel,
            firstMessage: request.firstMessage,
            nickname: request.nickname,
            preapprovedMcpTools: request.preapprovedTools,
            pluginDir: request.pluginDir,
          });
          return { ok: true, id };
        },
        close: (id) => this.endAgent(id),
      },
    });

    // Sessions in a Directory's worktrees (ours or Claude's own) belong to
    // that Directory: every workspace folder and user Directory.
    setAttributionDirectories(() => listDirectoryLocations(this.hostDirectories()));

    // Map an external agent's cwd/projectDir to its Directory name (here, the
    // owning workspace folder's name) — the identity areaMappings is keyed on — so
    // in-area seat placement works. Multi-root only.
    setDirectoryNameResolver(({ cwd, projectDir }) => {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || folders.length <= 1) return undefined;
      // Prefer a real cwd: most specific containing folder wins (nested folders).
      if (cwd) {
        const owning = folders
          .filter((f) => cwd === f.uri.fsPath || cwd.startsWith(f.uri.fsPath + path.sep))
          .sort((a, b) => b.uri.fsPath.length - a.uri.fsPath.length)[0];
        if (owning) return owning.name;
      }
      // External sessions expose only the hashed projectDir. Match a folder's own hash,
      // allowing a `<hash>-<subpath>` prefix so subdirectory sessions still resolve.
      if (projectDir) {
        const target = path.basename(projectDir);
        const hashOf = (fsPath: string): string => {
          try {
            return path.basename(getProjectDirPath(fsPath));
          } catch {
            return '';
          }
        };
        const owning = folders
          .map((f) => ({ f, hash: hashOf(f.uri.fsPath) }))
          .filter(
            ({ hash }) => hash.length > 0 && (target === hash || target.startsWith(`${hash}-`)),
          )
          .sort((a, b) => b.hash.length - a.hash.length)[0];
        if (owning) return owning.f.name;
      }
      return undefined;
    });

    // Create shared runtime (owns timer Maps, scanners, hook handler, dismissal tracker)
    this.runtime = new AgentRuntime(this.store, claudeProvider);

    this.initServer();
  }

  /** End an agent as its card's × does: its terminal disposed, or, with no
   *  terminal of ours, dismissed so the external scanner doesn't re-adopt it. */
  private endAgent(id: number): void {
    const agent = this.store.get(id);
    if (!agent) return;
    if (agent.terminalRef) {
      agent.terminalRef.dispose();
    } else {
      this.runtime.dismissalTracker.dismiss(agent.jsonlFile);
      this.runtime.removeAgent(id);
    }
  }

  /** This window's Permission mode, as persisted: the ONE place a launch reads it. */
  private permissionMode(): PermissionMode {
    const mode = this.adapter.getSetting<unknown>(GLOBAL_KEY_PERMISSION_MODE, undefined);
    return isPermissionMode(mode) ? mode : DEFAULT_PERMISSION_MODE;
  }

  /** Start an agent's terminal and register it for hook routing; its id. */
  private async launchTerminal(options: LaunchTerminalOptions): Promise<number> {
    const id = await launchNewTerminal(
      this.store.nextAgentId,
      this.store.nextTerminalIndex,
      this.store,
      this.runtime.activeAgentId,
      this.runtime.knownJsonlFiles,
      this.runtime.fileWatchers,
      this.runtime.pollingTimers,
      this.runtime.waitingTimers,
      this.runtime.permissionTimers,
      this.runtime.jsonlPollTimers,
      this.runtime.projectScanTimer,
      () => this.store.persist(),
      { ...options, mcp: this.mcp },
    );
    const agent = this.store.get(id);
    if (agent) this.runtime.registerAgent(agent.sessionId, id);
    return id;
  }

  private get extensionUri(): vscode.Uri {
    return this.context.extensionUri;
  }

  private get webview(): vscode.Webview | undefined {
    return this.webviewView?.webview;
  }

  /** Post a message to the webview, or buffer it if the iframe isn't ready
   *  yet. Drops silently when no view exists at all (matches prior behavior).
   *  Flushed by the `webviewReady` handler in resolveWebviewView. */
  private sendOrBuffer(message: Record<string, unknown>): void {
    const wv = this.webview;
    if (!wv) return;
    if (this.isWebviewReady) {
      wv.postMessage(message);
      return;
    }
    if (this.pendingBroadcasts.length >= MAX_PENDING_BROADCASTS) {
      console.warn(
        `[Pixel Agents] Webview buffer overflow (${MAX_PENDING_BROADCASTS}). webviewReady never arrived — dropping oldest message.`,
      );
      this.pendingBroadcasts.shift();
    }
    this.pendingBroadcasts.push(message);
  }

  /** This host's Directory contribution: every workspace folder, read-only in
   *  the office. Shared with the launch path, which needs the same union to
   *  name the agents it creates (adapters/vscode/hostDirectories.ts). */
  private hostDirectories(): HostDirectoryEntry[] {
    return workspaceDirectories();
  }

  /** The workspace folders the drawer lists: all of them while Show Workspace
   *  Folders is on, none while it is off (the default). Only the list is gated
   *  -- launches still name agents from every workspace folder, so their labels
   *  and Area mappings don't depend on the setting. */
  private shownHostDirectories(): HostDirectoryEntry[] {
    return this.adapter.getSetting<boolean>(GLOBAL_KEY_SHOW_HOST_DIRECTORIES, false)
      ? this.hostDirectories()
      : [];
  }

  /** Send the current union (user-defined + shown workspace folders) to the
   *  office. Also the success signal for a Directory mutation. */
  private sendDirectories(): void {
    invalidateAttributionDirectories();
    this.sendOrBuffer({
      type: 'directoriesLoaded',
      directories: listDirectories(this.shownHostDirectories()),
    });
  }

  private initServer(): void {
    this.pixelAgentsServer = new PixelAgentsServer();
    this.pixelAgentsServer.onHookEvent((providerId, event) => {
      this.runtime.handleHookEvent(providerId, event);
    });

    this.pixelAgentsServer
      .start({
        store: this.store,
        embedded: true,
        officeMcp: this.mcp,
        // Its /ws clients get the shells in their snapshot and keep their
        // cards in the order; only this window's webview opens one.
        pcShells: this.pcShells,
      })
      .then((config) => {
        // Server always starts regardless of hooks-enabled state.
        // It's the foundation for WebSocket transport and health monitoring.
        // Only hook installation/script-copy is gated by the toggle. The
        // runtime's single hooksEnabled ref follows the Claude provider until
        // the scanners grow per-provider awareness with the Settings UI.
        const hooksEnabled = getHooksEnabled(claudeProvider.id);
        this.runtime.hooksEnabled.current = hooksEnabled;
        if (hooksEnabled) {
          void this.installHooksIfConsented(config.port, config.token);
        }
        // An installed usage bridge runs the script from ~/.pixel-agents/hooks/:
        // bring it up to this version's copy.
        for (const provider of hookProviders) {
          provider.usageBridge?.refreshScript(this.context.extensionPath);
        }
        console.log(`[Pixel Agents] Server: ready on port ${config.port}`);
      })
      .catch((e) => {
        console.error(`[Pixel Agents] Failed to start server: ${e}`);
      });
  }

  /** Copy the hook script, THEN install the settings.json entries, surfacing
   *  every failure instead of swallowing it.
   *
   *  Script first, deliberately: an entry whose command points at a script that
   *  is not on disk makes Claude Code spawn a dead `node` for every event, so a
   *  failed copy must abort the install rather than run alongside it. And
   *  `hooksStatus: true` is sent ONLY after both steps succeeded — it reports
   *  actual install state, never intent (core/asyncapi.yaml). */
  private async installHooksAndScript(
    provider: HookProvider,
    port: number | undefined,
    token: string | undefined,
  ): Promise<void> {
    // The bundled claude-hook.js script belongs to the Claude provider alone;
    // another provider's install must neither copy it nor be blocked by it.
    if (provider.id === claudeProvider.id && !copyHookScript(this.context.extensionPath)) {
      vscode.window.showErrorMessage(
        'Pixel Agents: could not install the hook script — hooks not installed.',
      );
      await this.reportHooksStatus(provider);
      return;
    }
    try {
      await provider.installHooks(
        port !== undefined ? `http://127.0.0.1:${port}` : '',
        token ?? '',
      );
    } catch (err: unknown) {
      vscode.window.showErrorMessage(
        `Pixel Agents: ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.reportHooksStatus(provider);
      return;
    }
    // No success report here: both callers already produce a truthful hooksStatus (setHooksEnabled re-derives, the
    // startup path rides the webviewReady handshake). A second optimistic send is a duplicate the Intro's seq-driven
    // verdict could misread.
  }

  /**
   * The ordinary Settings-toggle path (the consent gate is separate, below).
   *
   * The preference is persisted only AFTER the install/uninstall settled, and
   * only when the resulting on-disk state agrees with what was asked. Writing
   * it first is how a user gets stranded: a failed uninstall leaves the entries
   * on disk and still firing, while a persisted hooks-off makes the next
   * activation skip the consent/install path entirely — never asked again, and
   * the checkbox reads "off" so clicking it would install rather than remove.
   */
  private async setHooksEnabled(provider: HookProvider, enabled: boolean): Promise<void> {
    if (enabled) {
      // An explicit Settings toggle IS the consent to modify the provider's
      // settings file.
      grantHooksConsent(provider.id);
      const serverConfig = this.pixelAgentsServer?.getConfig();
      await this.installHooksAndScript(provider, serverConfig?.port, serverConfig?.token);
    } else {
      try {
        await provider.uninstallHooks();
      } catch (err: unknown) {
        vscode.window.showErrorMessage(
          `Pixel Agents: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    // Re-derive rather than trust the call: installHooksAndScript already
    // swallows its own failures into an error message, and either way the file
    // on disk is the only authority for what is actually firing.
    let installed: boolean;
    try {
      installed = await provider.areHooksInstalled();
    } catch {
      return; // the failure was already surfaced; do not also persist on a guess
    }
    if (installed === enabled) {
      persistHooksEnabled(provider.id, enabled);
      // The runtime's single hooksEnabled ref gates the CLAUDE scanners; it
      // follows only the Claude provider until the scanners grow per-provider
      // awareness alongside the Settings UI.
      if (provider.id === claudeProvider.id) this.runtime.hooksEnabled.current = enabled;
      console.log(`[Pixel Agents] Hooks ${enabled ? 'enabled' : 'disabled'} by user`);
    }
    // Report the truth either way: on failure the entries are still on disk and
    // still firing, and a checkbox stuck "off" over live hooks offers no retry.
    this.sendOrBuffer({ ...hooksStatusMessage(provider, installed) });
  }

  /** Broadcast the ACTUAL install state, re-derived from the provider's settings file. Every failure path calls it so
   *  the Settings checkbox — which renders install state, not the preference — self-corrects. Standalone gets it for
   *  free (it re-derives after every toggle); VS Code has no equivalent seam, so failure paths report explicitly. */
  private async reportHooksStatus(provider: HookProvider): Promise<void> {
    try {
      this.sendOrBuffer({ ...hooksStatusMessage(provider, await provider.areHooksInstalled()) });
    } catch {
      // Never let a status broadcast mask the error already surfaced.
    }
  }

  /** First-run consent gate: never touch ~/.claude/settings.json until the
   *  user has approved it once (persisted in config.json, shared with the
   *  standalone CLI).
   *
   *  The dialog itself lives in the WEBVIEW, not in a native modal: the
   *  webviewReady handler sends a `hooksConsentRequest` and the app renders
   *  the same consent modal the standalone browser shows, so both surfaces
   *  ask on identical terms with one rendering. This method therefore only
   *  handles the two populations that are NOT asked:
   *
   *  - Consent already recorded → install straight away.
   *  - Our hooks ALREADY present but no recorded consent — a pre-consent
   *    version installed them silently — consent is granted here and the
   *    install runs with no prompt at all. That install is the 14 -> 12
   *    migration, and it only ever REDUCES scope: it drops UserPromptSubmit
   *    and TaskCreated, the two events that forwarded prompt text and were
   *    consumed by nothing. Nothing this user already had is expanded, so the
   *    friction of a prompt buys them nothing they do not already have.
   *    (This is deliberately NOT the general rule: consent for a fresh
   *    install is still asked for, in full, in the app.)
   *
   *  The fresh-install population gets nothing here — the ask happens when
   *  the office is opened, which also means hooks are not installed until the
   *  panel is first viewed. Fail-closed by construction: no answer, no write. */
  private async installHooksIfConsented(port: number, token: string): Promise<void> {
    if (getHooksConsent(claudeProvider.id) !== 'granted') {
      if (!(await claudeProvider.areHooksInstalled())) {
        return; // fresh install — the webview consent dialog owns this ask
      }
      // Already installed and already firing: grant and migrate silently.
      grantHooksConsent(claudeProvider.id);
    }
    await this.installHooksAndScript(claudeProvider, port, token);
    // Truthful success report for THIS path: a webviewReady handshake that
    // raced the install read the pre-install state, and installHooksAndScript
    // itself no longer sends an optimistic status (its other caller,
    // setHooksEnabled, re-derives on its own).
    await this.reportHooksStatus(claudeProvider);
  }

  /** This surface's half of carrying out a consent answer for one provider. The choice→action rule and the write
   *  order live in the shared consent modules, so the surfaces cannot drift on what counts as approval or on what a
   *  revised answer undoes; only these effects are VS Code-specific. */
  private consentEffects(provider: HookProvider): ConsentEffects {
    return {
      setHooksEnabled: (enabled) => this.setHooksEnabled(provider, enabled),
      uninstallHooks: async () => {
        try {
          await provider.uninstallHooks();
        } catch (err: unknown) {
          vscode.window.showErrorMessage(
            `Pixel Agents: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      },
      areHooksInstalled: () => provider.areHooksInstalled(),
      syncHooksPreferenceOff: () => {
        // Durable writes are the executor's own atomic recordHooksDecline;
        // this only mirrors the live runtime ref the CLAUDE scanners read.
        if (provider.id === claudeProvider.id) {
          this.runtime.hooksEnabled.current = false;
        }
      },
      reportHooksStatus: () => this.reportHooksStatus(provider),
    };
  }

  resolveWebviewView(webviewView: vscode.WebviewView) {
    this.webviewView = webviewView;
    // Fresh iframe; any prior buffer is for the destroyed iframe and obsolete
    // (the `webviewReady` handler resends current state via restoreAgents +
    // sendCurrentAgentStatuses + asset loaders).
    this.isWebviewReady = false;
    this.pendingBroadcasts = [];
    // The old iframe's editors are gone, and their unsaved changes with them.
    this.mcp.clientGone(this.editingClient);
    this.editingClient = {};
    const editingClient = this.editingClient;
    webviewView.onDidDispose(() => {
      // Nothing is posted to a dead view (sendOrBuffer drops what comes while
      // there is none); the next view's handshake resends the office.
      if (this.webviewView === webviewView) {
        this.webviewView = undefined;
        this.isWebviewReady = false;
      }
      this.mcp.clientGone(editingClient);
    });
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = getWebviewContent(webviewView.webview, this.extensionUri);

    webviewView.webview.onDidReceiveMessage(async (message) => {
      // The Pixel Office MCP's consent, its switches, the editing locks and the undos.
      if (this.mcp.handleMessage(message, editingClient, (m) => this.sendOrBuffer({ ...m }))) {
        return;
      }
      // PC shells: open, close, and a shell's card pressed (focusAgent with its id).
      if (handlePcShellMessage(this.pcShells, message, (m) => this.sendOrBuffer({ ...m }))) return;
      if (message.type === 'launchAgent') {
        const picked = rosterPick(message.palette, getPaletteCount());
        // Every launch comes from a drawer row and carries its Directory's
        // path; the Directory is resolved here, from the request, and handed
        // over beside the folder to run in. No directoryPath leaves
        // launchNewTerminal's own fallback — the first workspace folder —
        // exactly as it was.
        const directory = launchDirectoryFor(message.directoryPath);
        // The Permission mode is a persisted per-host setting, never a
        // per-launch field: the webview sends only where to launch (and,
        // picked from the roster, which character).
        const permissions = launchPermissions(claudeProvider, this.permissionMode());
        const directoryPath =
          typeof message.directoryPath === 'string' ? message.directoryPath : undefined;
        // Into the Directory, or into a new Worktree of its repo: the terminal
        // runs in the Worktree, the agent is still the Directory's. Any
        // workspace folder (multi-root included) or user Directory that is a repo.
        let intoWorktree: WorktreeTerminalLaunch | undefined;
        if (message.worktree === true) {
          const where = await this.worktrees.prepareLaunch(directoryPath, directory, message);
          if (!where) return;
          intoWorktree = where;
        }
        let launched: number | null;
        try {
          launched = await this.launchTerminal({
            cwd: directoryPath,
            ...intoWorktree,
            directory,
            ...permissions,
            palette: picked,
          });
        } catch (err) {
          console.error('[Pixel Agents] The terminal failed to start:', err);
          launched = null;
        }
        if (launched === null && intoWorktree)
          this.worktrees.unlaunched(directoryPath, intoWorktree);
        // A roster pick moves to the front of the roster, once an agent wears it.
        if (launched !== null) {
          const recent = recordCharacterUse(picked);
          if (recent) this.sendOrBuffer(recent);
        }
      } else if (message.type === 'focusAgent') {
        const agent = this.store.get(message.id);
        if (agent) {
          if (agent.terminalRef) {
            agent.terminalRef.show();
          } else if (agent.leadAgentId !== undefined) {
            // Teammate (tmux): focus the lead's terminal instead
            const lead = this.store.get(agent.leadAgentId);
            if (lead?.terminalRef) {
              lead.terminalRef.show();
            }
          }
        }
      } else if (message.type === 'closeAgent') {
        // A Worktree agent with uncommitted files is asked about first.
        this.worktrees.closeAgent(message, (id) => this.endAgent(id));
      } else if (message.type === 'requestWorktreeOptions') {
        this.worktrees.requestOptions(message, launchDirectoryFor(message.directoryPath));
      } else if (message.type === 'requestWorktrees' || message.type === 'decideWorktree') {
        this.worktrees.handleMessage(message);
      } else if (message.type === 'saveAgentSeats') {
        // Store seat assignments in a separate key (never touched by persistAgents)
        console.log(`[Pixel Agents] State: saveAgentSeats:`, JSON.stringify(message.seats));
        this.adapter.saveSeats(message.seats);
      } else if (message.type === 'saveCardOrder') {
        const loaded = saveCardOrder(
          this.adapter,
          message.order,
          // Agents' cards and PC shells' cards share the one order.
          (id) => this.store.has(id) || this.pcShells.has(id),
        );
        if (loaded) this.sendOrBuffer(loaded);
      } else if (message.type === 'saveCharacterProfiles') {
        // The broadcast goes through the store, so the embedded server's /ws
        // clients get it too (the panel hears it there); a refused save's
        // reply is for the panel alone.
        const send = (m: Record<string, unknown>) => this.sendOrBuffer(m);
        handleCharacterProfilesClientMessage(message, {
          broadcast: (m) => this.store.broadcast(m),
          reply: send,
          store: this.store,
          sharedRefsChanged: () => {
            this.sendDirectories();
            send(recentCharactersMessage());
          },
        });
        // A Save over an agent's Character edit takes away what its undo would restore.
        this.mcp.charactersChanged();
      } else if (message.type === 'exportFile') {
        await this.exportFile(message.filename, message.dataBase64);
      } else if (message.type === 'saveLayout') {
        writeLayoutToFile(message.layout as Record<string, unknown>);
        // An editor save over an agent's edit takes away what its undo would restore.
        this.mcp.layoutSaved();
      } else if (message.type === 'setSoundEnabled' || message.type === 'setSound') {
        // Shared with the standalone host. Through the store, so offices on the
        // embedded server's /ws play what this panel's Settings shows; a refused
        // setting's answer is for the panel alone.
        handleSoundMessage(
          message,
          this.adapter,
          (m) => this.store.broadcast({ ...m }),
          (m) => this.sendOrBuffer({ ...m }),
        );
      } else if (message.type === 'setLastSeenVersion') {
        this.adapter.setSetting(GLOBAL_KEY_LAST_SEEN_VERSION, message.version as string);
      } else if (message.type === 'setAgentLabel') {
        // Through the store, like the permission posture: its broadcast also
        // reaches offices on the embedded server's /ws, the same adapter.
        setAgentLabel(this.adapter, message.agentLabel, {
          broadcast: (m) => this.store.broadcast({ ...m }),
          reply: (m) => void this.webview?.postMessage(m),
        });
      } else if (message.type === 'setGhostHeadlessAgents') {
        this.adapter.setSetting(GLOBAL_KEY_GHOST_HEADLESS_AGENTS, message.enabled);
      } else if (message.type === 'setHooksEnabled') {
        // The provider id is echoed by the webview, never originated; an
        // unknown id names nothing to install into, so it is dropped like a
        // junk consent choice.
        const provider = hookProviderById(message.providerId);
        if (provider) void this.setHooksEnabled(provider, message.enabled as boolean);
      } else if (message.type === 'setUsageBridgeEnabled') {
        const provider = hookProviderById(message.providerId);
        if (provider?.usageBridge && typeof message.enabled === 'boolean') {
          void applyUsageBridgeChoice(provider, this.context.extensionPath, message.enabled).then(
            (status) => {
              if (status.error) {
                vscode.window.showErrorMessage(`Pixel Agents: ${status.error}`);
              }
              this.sendOrBuffer({ ...status });
            },
          );
        }
      } else if (isCliSignInMessage(message.type)) {
        // The Intro's sign-in step, shared with the standalone host. This
        // surface has one office: it is the client.
        cliSignIns.handle(message as Record<string, unknown>, this, (m) =>
          this.sendOrBuffer({ ...m }),
        );
      } else if (message.type === 'hooksConsentResponse') {
        const provider = hookProviderById(message.providerId);
        if (provider) {
          void applyConsentChoice(provider.id, message.choice, this.consentEffects(provider));
        }
      } else if (message.type === 'replayIntro') {
        // Settings → Replay the Intro: every ask again, whatever was answered.
        replayIntroAsks(hookProviders, this.mcp, (m) => this.sendOrBuffer(m));
      } else if (message.type === 'setShowAreas') {
        const enabled = message.enabled as boolean;
        this.adapter.setSetting(GLOBAL_KEY_SHOW_AREAS, enabled);
      } else if (
        message.type === 'saveDirectory' ||
        message.type === 'removeDirectory' ||
        message.type === 'requestDirectorySuggestions'
      ) {
        // Shared with the standalone host: same validation, same union, same
        // machine-wide config. This surface has a single office, so the
        // rebroadcast and the point-to-point reply are the same channel.
        handleDirectoryClientMessage(message as Record<string, unknown>, {
          hostDirectories: () => this.shownHostDirectories(),
          broadcast: (m) => this.sendOrBuffer(m),
          reply: (m) => this.sendOrBuffer(m),
          suggestions: () =>
            collectDirectorySuggestions(claudeProvider, this.shownHostDirectories()),
          // A Directory's default characters an agent's Character edit wrote, changed by hand.
          changed: () => this.mcp.charactersChanged(),
        });
      } else if (message.type === 'setShowHostDirectories') {
        if (typeof message.enabled === 'boolean') {
          this.adapter.setSetting(GLOBAL_KEY_SHOW_HOST_DIRECTORIES, message.enabled);
          this.sendDirectories();
        }
      } else if (message.type === 'setPermissionMode') {
        if (offeredPermissionModes(claudeProvider).includes(message.mode as PermissionMode)) {
          this.adapter.setSetting(GLOBAL_KEY_PERMISSION_MODE, message.mode);
          // Through the store, not straight to the webview: the store's
          // broadcast also reaches offices on the embedded server's /ws, which
          // launch in this same mode.
          this.store.broadcast({ type: 'permissionModeUpdated', mode: this.permissionMode() });
        }
      } else if (message.type === 'saveAreaMappings') {
        const mappings = message.mappings as Record<string, string[]>;
        const cfg = readConfig();
        cfg.vscode.areaMappings = mappings;
        writeConfig(cfg);
        // Mappings an agent's edit wrote, changed by hand: its undo no longer applies.
        this.mcp.layoutSaved();
      } else if (message.type === 'setWatchAllSessions') {
        const enabled = message.enabled as boolean;
        this.adapter.setSetting(GLOBAL_KEY_WATCH_ALL_SESSIONS, enabled);
        this.runtime.watchAllSessions.current = enabled;
        if (enabled) {
          // Clear only toggle-specific dismissals so global agents can be re-adopted
          for (const file of this.globalDismissedFiles) {
            this.runtime.dismissalTracker.clearDismissal(file);
          }
          this.globalDismissedFiles.clear();
        } else {
          // Remove all external agents not from the current workspace folders.
          // PathSet: an agent adopted via hooks carries Claude's spelling of the
          // project dir, which differs from VS Code's by drive-letter case on Windows.
          const workspaceDirs = new PathSet();
          for (const folder of vscode.workspace.workspaceFolders ?? []) {
            const dir = getProjectDirPath(folder.uri.fsPath);
            if (dir) workspaceDirs.add(dir);
          }
          const toRemove: number[] = [];
          for (const [id, agent] of this.store) {
            if (agent.isExternal && !workspaceDirs.has(agent.projectDir)) {
              toRemove.push(id);
            }
          }
          for (const id of toRemove) {
            const agent = this.store.get(id);
            if (agent) {
              this.runtime.dismissalTracker.dismiss(agent.jsonlFile);
              this.globalDismissedFiles.add(agent.jsonlFile);
              this.runtime.knownJsonlFiles.delete(agent.jsonlFile);
            }
            this.runtime.removeAgent(id);
          }
        }
      } else if (message.type === 'webviewReady') {
        // Flush any messages buffered while the iframe was loading. Mark
        // ready BEFORE flush so re-entrant broadcasts (triggered by handlers
        // below) go directly. Order is preserved: buffered first, new second.
        this.isWebviewReady = true;
        const buffered = this.pendingBroadcasts;
        this.pendingBroadcasts = [];
        for (const msg of buffered) {
          this.webview?.postMessage(msg);
        }
        // Provider capabilities: tool taxonomy for webview animation + subagent rendering.
        // Sent once before restoreAgents so characters render with correct animations
        // from the first frame.
        this.webview?.postMessage({
          type: 'providerCapabilities',
          readingTools: [...claudeProvider.readingTools],
          subagentToolNames: [...claudeProvider.subagentToolNames],
        });

        // Settings + Directory→Area mappings MUST be dispatched BEFORE restoreAgents
        // and the auto-spawn path. Both paths emit `agentCreated` postMessages via
        // AgentStateStore events; the webview's handler routes each agent through
        // OfficeState.findFreeSeat(directoryName), which depends on `areaMappings`.
        // If we restore agents first, Stage-1 (in-Area) is silently skipped for
        // restored / auto-spawned agents and their preferred Area placement is lost.
        const { soundEnabled, sound } = soundSettingsOf(this.adapter);
        const lastSeenVersion = this.adapter.getSetting<string>(GLOBAL_KEY_LAST_SEEN_VERSION, '');
        const extensionVersion =
          (this.context.extension.packageJSON as { version?: string }).version ?? '';
        const watchAllSessions = this.adapter.getSetting<boolean>(
          GLOBAL_KEY_WATCH_ALL_SESSIONS,
          false,
        );
        const ghostHeadlessAgents = this.adapter.getSetting<boolean>(
          GLOBAL_KEY_GHOST_HEADLESS_AGENTS,
          false,
        );
        this.runtime.watchAllSessions.current = watchAllSessions;
        // settingsLoaded.hooksEnabled stays a single boolean carrying the
        // CLAUDE provider's preference until the Settings UI grows a
        // per-provider list.
        const hooksEnabled = getHooksEnabled(claudeProvider.id);
        const showAreas = this.adapter.getSetting<boolean>(GLOBAL_KEY_SHOW_AREAS, false);
        const showHostDirectories = this.adapter.getSetting<boolean>(
          GLOBAL_KEY_SHOW_HOST_DIRECTORIES,
          false,
        );
        const config = readConfig();
        this.webview?.postMessage({
          type: 'settingsLoaded',
          soundEnabled,
          sound,
          lastSeenVersion,
          extensionVersion,
          watchAllSessions,
          agentLabel: storedAgentLabel(this.adapter),
          ghostHeadlessAgents,
          hooksEnabled,
          externalAssetDirectories: config.externalAssetDirectories,
          showAreas,
          permissionMode: this.permissionMode(),
          offeredPermissionModes: offeredPermissionModes(claudeProvider),
          showHostDirectories,
        });

        // One status + at most one consent ask PER PROVIDER. Install state is distinct from the hooksEnabled
        // preference, which defaults true while consent is pending. Opening the office is the moment the user can be
        // asked, so the ask rides this handshake; consentGate owns every condition (standalone calls the same
        // function). Dismissing sends nothing and re-asks next handshake; either durable answer closes the gate for
        // good. An embedded webview is privileged by construction — our own iframe, reached through no socket.
        for (const provider of hookProviders) {
          // One provider's unreadable settings file degrades to installed=false (the executor's fail-closed read: no
          // choice uninstalls on a guess) rather than aborting the handshake before restored agents are sent, or
          // blocking the other providers' statuses.
          const installed = await provider.areHooksInstalled().catch((err: unknown) => {
            console.error(
              `[Pixel Agents] hooks status check failed for provider ${provider.id}:`,
              err,
            );
            return false;
          });
          this.webview?.postMessage(hooksStatusMessage(provider, installed));
          const consentRequest = hooksConsentRequest(
            {
              installed,
              hooksEnabled: getHooksEnabled(provider.id),
              consentAnswered: getHooksConsent(provider.id) !== 'unanswered',
              privileged: true,
            },
            provider,
          );
          if (consentRequest) this.webview?.postMessage(consentRequest);
        }

        // The Pixel Office MCP: its settings, what an agent edit's undo would
        // revert, and its Intro step while unanswered — after the hooks asks.
        this.mcp.handshake((message) => void this.webview?.postMessage(message));

        // Usage bars: install state and the last known account usage.
        for (const message of usageSnapshotMessages()) this.webview?.postMessage(message);

        // Directory→Area mappings (must arrive before any agentCreated/existingAgents
        // so OfficeState.findFreeSeat has the dict when characters are placed).
        this.webview?.postMessage({
          type: 'areaMappingsLoaded',
          mappings: config.vscode.areaMappings ?? {},
        });
        // Before the agents, so their cards appear in order rather than reshuffle.
        this.webview?.postMessage(cardOrderMessage(this.adapter));

        restoreAgents(
          this.adapter,
          this.store.nextAgentId,
          this.store.nextTerminalIndex,
          this.store,
          this.runtime.knownJsonlFiles,
          this.runtime.fileWatchers,
          this.runtime.pollingTimers,
          this.runtime.waitingTimers,
          this.runtime.permissionTimers,
          this.runtime.jsonlPollTimers,
          this.runtime.projectScanTimer,
          this.runtime.activeAgentId,
        );
        // Register all restored agents with hook handler
        for (const agent of this.store.values()) {
          this.runtime.registerAgent(agent.sessionId, agent.id);
        }

        // The Worktrees we made, as a follow-up to the handshake.
        this.worktrees.sendSnapshot();

        // Auto-spawn: launch one agent on first webviewReady if the setting is
        // enabled and no agents are currently running.
        if (
          !this.autoSpawnAttempted &&
          vscode.workspace.getConfiguration().get<boolean>(CONFIG_KEY_AUTO_SPAWN_AGENT, false) &&
          this.store.size === 0
        ) {
          this.autoSpawnAttempted = true;
          console.log('[Pixel Agents] Auto-spawning agent on startup');
          // When the user also opted into autoShowPanel, skip terminal.show()
          // so the panel view stays on Pixel Agents. The terminal still runs;
          // clicking the character focuses it via the focusAgent handler.
          const autoShowPanel = vscode.workspace
            .getConfiguration()
            .get<boolean>(CONFIG_KEY_AUTO_SHOW_PANEL, false);
          // No directoryPath: the workspace fallback. Auto-spawn is a launch
          // like any other, so it runs in the same persisted Permission mode.
          await this.launchTerminal({
            ...launchPermissions(claudeProvider, this.permissionMode()),
            suppressShow: autoShowPanel,
          });
        } else {
          // Mark as attempted even when skipping, so subsequent panel focuses
          // (which retrigger webviewReady) never auto-spawn unexpectedly.
          this.autoSpawnAttempted = true;
        }

        // Contribute the host's native context as read-only Directories — every
        // workspace folder, single-root included (the counterpart of standalone
        // contributing its start directory) — merged with the user-defined ones
        // from the machine-wide config. Sent unconditionally: user-defined
        // Directories exist even in a window with no folder open. What a plain
        // "+ Agent" tap does depends on the Default directory — see BottomToolbar.
        this.sendDirectories();

        // Ensure project scan runs even with no restored agents (to adopt external terminals)
        const wsFolders = vscode.workspace.workspaceFolders;
        const projectDir = getProjectDirPath();
        const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        console.log(`[Pixel Agents] Debug: Platform: ${process.platform}, arch: ${process.arch}`);
        console.log('[Extension] workspaceRoot:', workspaceRoot);
        console.log('[Extension] projectDir:', projectDir);
        this.runtime.startProjectScan(projectDir);

        // Start external session scanning (detects VS Code extension panel sessions)
        this.runtime.startExternalScanning(projectDir);

        // In multi-root workspaces, also scan project dirs for all other folders
        // so agents running in any workspace folder are discovered
        if (wsFolders && wsFolders.length > 1) {
          for (const folder of wsFolders) {
            const folderProjectDir = getProjectDirPath(folder.uri.fsPath);
            if (folderProjectDir && folderProjectDir !== projectDir) {
              console.log(`[Pixel Agents] Registering additional project dir: ${folderProjectDir}`);
              this.runtime.startProjectScan(folderProjectDir);
            }
          }
        }

        this.runtime.startStaleCheck();

        // Character profiles (the cast agents are drawn from), before any asset or layout
        this.webview?.postMessage(characterProfilesLoadedMessage());
        this.webview?.postMessage(recentCharactersMessage());

        // Load furniture assets BEFORE sending layout
        (async () => {
          try {
            console.log('[Extension] Loading furniture assets...');
            const extensionPath = this.extensionUri.fsPath;
            console.log('[Extension] extensionPath:', extensionPath);

            // Check bundled location first: extensionPath/dist/assets/
            const bundledAssetsDir = path.join(extensionPath, 'dist', 'assets');
            let assetsRoot: string | null = null;
            if (fs.existsSync(bundledAssetsDir)) {
              console.log('[Extension] Found bundled assets at dist/');
              assetsRoot = path.join(extensionPath, 'dist');
            } else if (workspaceRoot) {
              // Fall back to workspace root (development or external assets)
              console.log('[Extension] Trying workspace for assets...');
              assetsRoot = workspaceRoot;
            }

            if (!assetsRoot) {
              console.log('[Extension] ⚠️  No assets directory found');
              if (this.webview) {
                sendLayout(this.webview, this.defaultLayout);
                // Send agent statuses AFTER layoutLoaded so characters exist when messages arrive
                sendCurrentAgentStatuses(this.store, this.webview);
                this.startLayoutWatcher();
              }
              return;
            }

            console.log('[Extension] Using assetsRoot:', assetsRoot);
            this.assetsRoot = assetsRoot;

            // Load bundled default layout
            this.defaultLayout = loadDefaultLayout(assetsRoot);

            // Character sprites from external directories (the built-in cast is the profiles)
            const charSprites = await this.loadExternalCharacterSprites();
            if (this.webview) sendCharacterSpritesToWebview(this.webview, charSprites);

            // Load pet sprites (bundled + external)
            const petSprites = await this.loadAllPetSprites();
            if (petSprites && this.webview) {
              console.log(
                `[Extension] ${petSprites.pets.length} pet sprites loaded, sending to webview`,
              );
              sendPetSpritesToWebview(this.webview, petSprites);
            }

            // Load floor tiles
            const floorTiles = await loadFloorTiles(assetsRoot);
            if (floorTiles && this.webview) {
              console.log('[Extension] Floor tiles loaded, sending to webview');
              sendFloorTilesToWebview(this.webview, floorTiles);
            }

            // Load wall tiles
            const wallTiles = await loadWallTiles(assetsRoot);
            if (wallTiles && this.webview) {
              console.log('[Extension] Wall tiles loaded, sending to webview');
              sendWallTilesToWebview(this.webview, wallTiles);
            }

            // Load carpet tiles (auto-tile sprite sets, 3 demo variants by default)
            const carpetTiles = await loadCarpetTiles(assetsRoot);
            if (carpetTiles && this.webview) {
              console.log('[Extension] Carpet tiles loaded, sending to webview');
              sendCarpetTilesToWebview(this.webview, carpetTiles);
            }

            const assets = await this.loadAllFurnitureAssets();
            if (assets && this.webview) {
              console.log('[Extension] ✅ Assets loaded, sending to webview');
              sendAssetsToWebview(this.webview, assets);
            }
            // What the Pixel Office MCP's tools describe (list_catalog, get_layout, edit_layout).
            this.officeAssets = {
              catalog: assets?.catalog ?? [],
              floorPatterns: floorTiles?.sprites.length ?? 0,
              wallSets: wallTiles?.sets.length ?? 0,
              carpets: carpetTiles?.sets.length ?? 0,
              pets: petSprites?.manifests ?? [],
            };
          } catch (err) {
            console.error('[Extension] ❌ Error loading assets:', err);
          }
          // Always send saved layout (or null for default)
          if (this.webview) {
            console.log('[Extension] Sending saved layout');
            sendLayout(this.webview, this.defaultLayout);
            // Send agent statuses AFTER layoutLoaded so characters exist when messages arrive
            sendCurrentAgentStatuses(this.store, this.webview);
            this.startLayoutWatcher();
          }
        })();
        sendExistingAgents(this.store, this.adapter, this.webview);
        // The live PC shells (their cards, their lit PCs).
        this.webview?.postMessage(this.pcShells.message());
      } else if (message.type === 'requestDiagnostics') {
        // Send connection diagnostics for all agents to the Debug View
        this.webview?.postMessage({
          type: 'agentDiagnostics',
          agents: buildAgentDiagnostics(this.store),
        });
      } else if (message.type === 'openSessionsFolder') {
        const projectDir = getProjectDirPath();
        if (projectDir && fs.existsSync(projectDir)) {
          vscode.env.openExternal(vscode.Uri.file(projectDir));
        }
      } else if (message.type === 'exportLayout') {
        // The layout on screen, unsaved changes included, not the saved file.
        const layout = message.layout as unknown;
        if (!isRecord(layout)) {
          vscode.window.showWarningMessage('Pixel Agents: No layout to export.');
          return;
        }
        const uri = await vscode.window.showSaveDialog({
          filters: { 'JSON Files': ['json'] },
          defaultUri: vscode.Uri.file(path.join(os.homedir(), 'pixel-agents-layout.json')),
        });
        if (uri) {
          fs.writeFileSync(uri.fsPath, JSON.stringify(layout, null, 2), 'utf-8');
          vscode.window.showInformationMessage('Pixel Agents: Layout exported successfully.');
        }
      } else if (message.type === 'addExternalAssetDirectory') {
        const uris = await vscode.window.showOpenDialog({
          canSelectFolders: true,
          canSelectFiles: false,
          canSelectMany: false,
          openLabel: 'Select Asset Directory',
        });
        if (!uris || uris.length === 0) return;
        const newPath = uris[0].fsPath;
        const cfg = readConfig();
        if (!cfg.externalAssetDirectories.includes(newPath)) {
          cfg.externalAssetDirectories.push(newPath);
          writeConfig(cfg);
        }
        await this.reloadAndSendCharacters();
        await this.reloadAndSendPets();
        await this.reloadAndSendFurniture();
        this.webview?.postMessage({
          type: 'externalAssetDirectoriesUpdated',
          dirs: cfg.externalAssetDirectories,
        });
      } else if (message.type === 'removeExternalAssetDirectory') {
        const cfg = readConfig();
        cfg.externalAssetDirectories = cfg.externalAssetDirectories.filter(
          (d) => d !== (message.path as string),
        );
        writeConfig(cfg);
        await this.reloadAndSendCharacters();
        await this.reloadAndSendPets();
        await this.reloadAndSendFurniture();
        this.webview?.postMessage({
          type: 'externalAssetDirectoriesUpdated',
          dirs: cfg.externalAssetDirectories,
        });
      } else if (message.type === 'importLayout') {
        const uris = await vscode.window.showOpenDialog({
          filters: { 'JSON Files': ['json'] },
          canSelectMany: false,
        });
        if (!uris || uris.length === 0) return;
        try {
          const raw = fs.readFileSync(uris[0].fsPath, 'utf-8');
          const imported = JSON.parse(raw) as Record<string, unknown>;
          if (imported.version !== 1 || !Array.isArray(imported.tiles)) {
            vscode.window.showErrorMessage('Pixel Agents: Invalid layout file.');
            return;
          }
          writeLayoutToFile(imported);
          this.webview?.postMessage({ type: 'layoutLoaded', layout: imported });
          vscode.window.showInformationMessage('Pixel Agents: Layout imported successfully.');
        } catch {
          vscode.window.showErrorMessage('Pixel Agents: Failed to read or parse layout file.');
        }
      }
    });

    this.watchTerminals();
  }

  /** The window's terminal listeners, registered once (see `terminalListeners`). */
  private watchTerminals(): void {
    if (this.terminalListeners) return;
    this.terminalListeners = [
      vscode.window.onDidChangeActiveTerminal((terminal) => {
        if (!terminal) return;
        this.runtime.activeAgentId.current = null;
        for (const [id, agent] of this.store) {
          if (agent.terminalRef && agent.terminalRef === terminal) {
            this.runtime.activeAgentId.current = id;
            this.webview?.postMessage({ type: 'agentSelected', id });
            break;
          }
        }
      }),
      vscode.window.onDidCloseTerminal((closed) => {
        for (const [id, agent] of this.store) {
          if (agent.terminalRef && agent.terminalRef === closed) {
            if (this.runtime.activeAgentId.current === id) {
              this.runtime.activeAgentId.current = null;
            }
            // If this is a team lead, remove its teammates
            if (agent.isTeamLead) {
              this.runtime.removeTeammates(id);
            }
            // Dismiss JSONL so external scanner doesn't re-adopt it
            this.runtime.dismissalTracker.dismiss(agent.jsonlFile);
            this.runtime.unregisterAgent(agent.sessionId);
            this.runtime.removeAgent(id);
            // Its process is gone (however it left: the card's x, /exit, the
            // user closing the terminal in VS Code): the leave rules apply once
            // no other agent runs in its Worktree. In the background — closing
            // never waits on git.
            void retireWorktreesLeftBy(this.store, agent);
          }
        }
      }),
    ];
  }

  /** Export current saved layout as a versioned default-layout-{N}.json (dev utility) */
  exportDefaultLayout(): void {
    const layout = readLayoutFromFile();
    if (!layout) {
      vscode.window.showWarningMessage('Pixel Agents: No saved layout found.');
      return;
    }
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspaceRoot) {
      vscode.window.showErrorMessage('Pixel Agents: No workspace folder found.');
      return;
    }
    const assetsDir = path.join(workspaceRoot, 'webview-ui', 'public', 'assets');

    // Find the next revision number
    let maxRevision = 0;
    if (fs.existsSync(assetsDir)) {
      for (const file of fs.readdirSync(assetsDir)) {
        const match = /^default-layout-(\d+)\.json$/.exec(file);
        if (match) {
          maxRevision = Math.max(maxRevision, parseInt(match[1], 10));
        }
      }
    }
    const nextRevision = maxRevision + 1;
    layout[LAYOUT_REVISION_KEY] = nextRevision;

    const targetPath = path.join(assetsDir, `default-layout-${nextRevision}.json`);
    const json = JSON.stringify(layout, null, 2);
    fs.writeFileSync(targetPath, json, 'utf-8');
    vscode.window.showInformationMessage(
      `Pixel Agents: Default layout exported as revision ${nextRevision} to ${targetPath}`,
    );
  }

  private async loadAllFurnitureAssets(): Promise<LoadedAssets | null> {
    if (!this.assetsRoot) return null;
    return loadAllFurniture(this.assetsRoot, readConfig().externalAssetDirectories);
  }

  private loadExternalCharacterSprites(): Promise<LoadedCharacterSprites> {
    return loadExternalCharacters(readConfig().externalAssetDirectories);
  }

  /** Save a file the webview generated (character sheet, roster zip, profile JSON) via the save dialog. */
  private async exportFile(filename: unknown, dataBase64: unknown): Promise<void> {
    if (typeof filename !== 'string' || typeof dataBase64 !== 'string') return;
    const safeName = path.basename(filename) || 'export';
    const ext = path.extname(safeName).slice(1);
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(path.join(os.homedir(), safeName)),
      filters: ext ? { [ext.toUpperCase()]: [ext] } : undefined,
    });
    if (!uri) return;
    try {
      fs.writeFileSync(uri.fsPath, Buffer.from(dataBase64, 'base64'));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Pixel Agents: Failed to save ${uri.fsPath}: ${reason}`);
      return;
    }
    vscode.window.showInformationMessage(`Pixel Agents: Saved ${path.basename(uri.fsPath)}.`);
  }

  private async loadAllPetSprites(): Promise<LoadedPetSprites | null> {
    if (!this.assetsRoot) return null;
    return loadAllPets(this.assetsRoot, readConfig().externalAssetDirectories);
  }

  private async reloadAndSendFurniture(): Promise<void> {
    if (!this.assetsRoot || !this.webview) return;
    try {
      const assets = await this.loadAllFurnitureAssets();
      if (assets) {
        sendAssetsToWebview(this.webview, assets);
        if (this.officeAssets) this.officeAssets.catalog = assets.catalog;
      }
    } catch (err) {
      console.error('[Extension] Error reloading furniture assets:', err);
    }
  }

  private async reloadAndSendCharacters(): Promise<void> {
    if (!this.assetsRoot || !this.webview) return;
    try {
      sendCharacterSpritesToWebview(this.webview, await this.loadExternalCharacterSprites());
    } catch (err) {
      console.error('[Extension] Error reloading character sprites:', err);
    }
  }

  private async reloadAndSendPets(): Promise<void> {
    if (!this.assetsRoot || !this.webview) return;
    try {
      const pets = await this.loadAllPetSprites();
      if (pets) {
        sendPetSpritesToWebview(this.webview, pets);
        if (this.officeAssets) this.officeAssets.pets = pets.manifests;
      }
    } catch (err) {
      console.error('[Extension] Error reloading pet sprites:', err);
    }
  }

  private startLayoutWatcher(): void {
    if (this.layoutWatcher) return;
    this.layoutWatcher = watchLayoutFile((layout) => {
      console.log('[Pixel Agents] External layout change — pushing to webview');
      this.webview?.postMessage({ type: 'layoutLoaded', layout });
    });
  }

  /** Deactivation: retire no Worktree from here on (a window reload keeps
   *  its terminals running, and the next activation's sweep handles any that
   *  really ended), then let git work already under way finish. */
  async shutdown(): Promise<void> {
    const stopping = this.worktrees.stop();
    cliSignIns.dispose();
    this.dispose();
    await stopping;
  }

  dispose() {
    for (const listener of this.terminalListeners ?? []) listener.dispose();
    this.terminalListeners = null;
    this.worktrees.dispose();
    this.pcShells.dispose();
    this.pixelAgentsServer?.stop();
    this.pixelAgentsServer = null;
    // Every agent's token dies with this window's server (and its config files go).
    this.mcp.dispose();
    this.runtime.dispose();
    this.layoutWatcher?.dispose();
    this.layoutWatcher = null;
    this.characterProfilesWatcher.dispose();
    this.store.dispose();
  }
}

function getWebviewContent(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const distPath = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
  const indexPath = vscode.Uri.joinPath(distPath, 'index.html').fsPath;

  let html = fs.readFileSync(indexPath, 'utf-8');

  html = html.replace(/(href|src)="\.\/([^"]+)"/g, (_match, attr, filePath) => {
    const fileUri = vscode.Uri.joinPath(distPath, filePath);
    const webviewUri = webview.asWebviewUri(fileUri);
    return `${attr}="${webviewUri}"`;
  });

  return html;
}
