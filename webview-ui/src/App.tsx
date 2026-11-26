import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import type { AgentLabelSetting } from '../../core/src/agentLabelSetting.js';
import { toMajorMinor } from './changelogData.js';
import { castStore } from './characters/castStore.js';
import { replayPalette } from './characters/profiles.js';
import { CharactersView } from './characters/ui/CharactersView.js';
import { AgentCardBar } from './components/AgentCardBar.js';
import { AgentEditUndoBar } from './components/AgentEditUndoBar.js';
import { BottomToolbar } from './components/BottomToolbar.js';
import type { Card } from './components/cardBar.js';
import { ChangelogModal } from './components/ChangelogModal.js';
import { ConnectionIndicator } from './components/ConnectionIndicator.js';
import { DebugView } from './components/DebugView.js';
import { DirectoryModal } from './components/DirectoryModal.js';
import { EditActionBar } from './components/EditActionBar.js';
import { IntroDialog } from './components/IntroDialog.js';
import { LoadingScene } from './components/LoadingScene.js';
import { MigrationNotice } from './components/MigrationNotice.js';
import { NewWorktreeModal } from './components/NewWorktreeModal.js';
import { TerminalDrawer } from './components/TerminalDrawer.js';
import { TerminalHideRibbon } from './components/TerminalHideRibbon.js';
import { VersionIndicator } from './components/VersionIndicator.js';
import {
  CloseAgentQuestionDialog,
  WorktreeDecisionDialog,
} from './components/WorktreeDecisionDialog.js';
import { WorktreeRejectedModal } from './components/WorktreeRejectedModal.js';
import { MobileZoomLevel, ZoomControls } from './components/ZoomControls.js';
import {
  CARD_BAR_TOP_PX,
  CONVERSATION_SIDEBAR_WIDTH_PX,
  OFFICE_CANVAS_TEST_ID,
  TERMINAL_SIDEBAR_WIDTH_PX,
} from './constants.js';
import type { ConversationSearchScope } from './conversations/ConversationList.js';
import { ConversationSearch } from './conversations/ConversationSearch.js';
import { ConversationSidebar } from './conversations/ConversationSidebar.js';
import { useConversationSidebar } from './conversations/useConversationSidebar.js';
import type { WorktreesListing } from './conversations/WorktreeList.js';
import { useDirectoryEditor } from './hooks/useDirectoryEditor.js';
import { useEditorActions } from './hooks/useEditorActions.js';
import { useEditorKeyboard } from './hooks/useEditorKeyboard.js';
import { type Directory, useExtensionMessages } from './hooks/useExtensionMessages.js';
import { useIntroTour } from './hooks/useIntroTour.js';
import { useIsMobile } from './hooks/useIsMobile.js';
import { useKeyboardViewport } from './hooks/useKeyboardViewport.js';
import { useLaunchActions } from './hooks/useLaunchActions.js';
import { popClass, usePresence } from './hooks/usePresence.js';
import { useTerminalDrawer } from './hooks/useTerminalDrawer.js';
import { MobileMenu, MobileMenuButton } from './mobile/MobileMenu.js';
import { MobileShell } from './mobile/MobileShell.js';
import { useMobileMenu } from './mobile/useMobileMenu.js';
import { useMobileShell } from './mobile/useMobileShell.js';
import { MusicPlayer } from './music/MusicPlayer.js';
import { FurnitureLabel } from './office/components/FurnitureLabel.js';
import { OfficeCanvas } from './office/components/OfficeCanvas.js';
import { ToolOverlay } from './office/components/ToolOverlay.js';
import { EditorState } from './office/editor/editorState.js';
import { EditorToolbar } from './office/editor/EditorToolbar.js';
import { OfficeState } from './office/engine/officeState.js';
import { isRotatable } from './office/layout/furnitureCatalog.js';
import { migrateLayoutColors } from './office/layout/layoutSerializer.js';
import { overlayProjection } from './office/projection.js';
import { getPetCount } from './office/sprites/petSpriteData.js';
import { EditTool, type OfficeLayout, TILE_SIZE } from './office/types.js';
import { useAgentLayoutEdits } from './officeMcp/useAgentLayoutEdits.js';
import { useOfficeMcp } from './officeMcp/useOfficeMcp.js';
import { PcDirectorySelector } from './pcShells/PcDirectorySelector.js';
import { PcShellCloseDialog } from './pcShells/PcShellCloseDialog.js';
import { PcShellRejectedModal } from './pcShells/PcShellRejectedModal.js';
import { closePcShell } from './pcShells/pcShellStore.js';
import { usePcShellPanels } from './pcShells/usePcShellPanels.js';
import { isBrowserRuntime, isE2E, officeRunsTerminals } from './runtime.js';
import { SettingsWindow } from './settings/SettingsWindow.js';
import { installTestHooks } from './testHooks.js';
import { transport } from './transport/index.js';
import { TutorialPanel } from './tutorial/TutorialPanel.js';
import { useTutorial } from './tutorial/useTutorial.js';
import { UsageBars } from './usage/UsageBars.js';
import { useUsageBarsShown } from './usage/useUsageBarsShown.js';
import { useUsageBridge } from './usage/useUsageBridge.js';
import { useNewWorktree } from './worktrees/useNewWorktree.js';

// Game state lives outside React — updated imperatively by message handlers
const officeStateRef = { current: null as OfficeState | null };
const editorState = new EditorState();

// Test-only observability hooks (message/sound logs, addAgent wrapper, selectAgent).
// Installed only under the e2e harness so they never patch prototypes or grow
// unbounded logs in a real user's session.
if (isE2E) installTestHooks(officeStateRef);

/** The name of the character a palette wears, in the cast as it stands. */
const characterNameOf = (palette: number): string | undefined =>
  castStore.getState().profiles[palette]?.name || undefined;

function getOfficeState(): OfficeState {
  if (!officeStateRef.current) {
    const os = new OfficeState();
    // A Furniture label names the agent at a piece by its character's name too.
    os.pieces.setCharacterName(characterNameOf);
    officeStateRef.current = os;
  }
  return officeStateRef.current;
}

function App() {
  // Browser runtime (dev or static dist): dispatch mock messages after the
  // useExtensionMessages listener has been registered.
  useEffect(() => {
    // browserMock is for Vite dev mode only (UI prototyping without a server).
    // In standalone server mode, the server sends all state over WebSocket.
    // In VS Code mode, the extension sends all state via postMessage.
    if (isBrowserRuntime && import.meta.env.DEV) {
      void import('./browserMock.js').then(({ dispatchMockMessages }) => dispatchMockMessages());
    }
  }, []);

  const editor = useEditorActions(getOfficeState, editorState);

  const isEditDirty = useCallback(
    () => editor.isEditMode && editor.isDirty,
    [editor.isEditMode, editor.isDirty],
  );
  // While the editor holds unsaved changes, agents' layout edits wait (the server's lock).
  const agentLayoutEdits = useAgentLayoutEdits(editor.isEditMode && editor.isDirty, getOfficeState);

  const {
    agents,
    selectedAgent,
    agentTools,
    agentStatuses,
    agentSeenActivity,
    subagentTools,
    subagentCharacters,
    layoutReady,
    layoutWasReset,
    loadedAssets,
    directories,
    directoryRejection,
    directorySaved,
    directorySuggestions,
    worktreeRejection,
    dismissWorktreeRejection,
    worktreesByDirectory,
    worktreesCliName,
    worktreeDecisionError,
    agentCloseQuestion,
    clearAgentCloseQuestion,
    agentDirectoryNames,
    externalAssetDirectories,
    lastSeenVersion,
    extensionVersion,
    watchAllSessions,
    setWatchAllSessions,
    agentLabel,
    setAgentLabel,
    ghostHeadlessAgents,
    setGhostHeadlessAgents,
    hooksInstalled,
    hooksStatusSeq,
    hooksDisclosure,
    consentRequest,
    dismissConsentRequest,
    areaMappings,
    setAreaMappings,
    showAreas,
    setShowAreas,
    permissionMode,
    setPermissionMode,
    offeredPermissionModes,
    showHostDirectories,
    setShowHostDirectories,
    uploadDirectory,
    officeReadOnly,
    terminalAvailable,
    terminalUnavailableReason,
    terminalAgentIds,
    panes,
    cards,
    saveCardOrder,
  } = useExtensionMessages(getOfficeState, editor.setLastSavedLayout, isEditDirty);
  const usage = useUsageBridge();
  const showUsageBars = useUsageBarsShown(usage);

  // Show migration notice once layout reset is detected
  const [migrationNoticeDismissed, setMigrationNoticeDismissed] = useState(false);
  const showMigrationNotice = layoutWasReset && !migrationNoticeDismissed;

  const [isChangelogOpen, setIsChangelogOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  // The Layout editor's panel, kept on screen while it rolls shut.
  const editorPanel = usePresence(editor.isEditMode);
  const sidebar = useConversationSidebar(terminalAvailable, officeReadOnly);
  const worktreesListing = useMemo<WorktreesListing>(
    () => ({
      byDirectory: worktreesByDirectory,
      cliName: worktreesCliName,
      error: worktreeDecisionError,
    }),
    [worktreesByDirectory, worktreesCliName, worktreeDecisionError],
  );
  const { hasSidebar } = sidebar;
  // The phone menu (recent conversations + Settings).
  const menu = useMobileMenu();
  const [isCharactersOpen, setIsCharactersOpen] = useState(false);
  const openCharacters = useCallback(() => {
    setIsSettingsOpen(false);
    setIsCharactersOpen(true);
  }, []);
  const closeCharacters = useCallback(() => setIsCharactersOpen(false), []);
  const [isDebugMode, setIsDebugMode] = useState(false);

  // Mobile shell (phones, touch tablets): office and terminal as sliding
  // full-screen pages with the cards in a bottom bar. Desktop keeps the
  // right-docked drawer.
  const isMobile = useIsMobile();
  // Software keyboard: whether it is up (the key bar shows), and the height
  // to clamp the shell to so the terminal shrinks (and the PTY resizes)
  // instead of hiding its input line under the keys (iOS only — Android
  // resizes the layout viewport itself).
  const keyboard = useKeyboardViewport(isMobile);
  // The office's imperative character selection, mirrored into React so the
  // card bars can restyle the focused agent's card on canvas taps.
  const focusedAgentId = useSyncExternalStore(
    useCallback((onChange: () => void) => getOfficeState().subscribeSelection(onChange), []),
    () => getOfficeState().selectedAgentId,
  );

  // Standalone only: every input here stays false/empty under VS Code. Owns the
  // active tab on both shells; the desktop-only bits (isOpen, width, resize)
  // are simply unread on mobile, where the sliding track plays the drawer.
  const terminalDrawer = useTerminalDrawer({
    panes,
    getOfficeState,
    agentTools,
    agentStatuses,
    agentSeenActivity,
    besidePx: hasSidebar && sidebar.open ? CONVERSATION_SIDEBAR_WIDTH_PX : 0,
  });

  const { launch: launchAgent, resume: resumeAndFocus } = useLaunchActions(
    terminalDrawer.expectLaunch,
  );
  // A drawer row's worktree button asks for the new Worktree's name and base
  // first (NewWorktreeModal); every other launch goes straight out.
  const newWorktree = useNewWorktree(launchAgent);
  const { open: askNewWorktree } = newWorktree;
  const launchIntoDirectory = useCallback(
    (directory: Directory, palette?: number, worktree?: boolean) => {
      if (worktree) askNewWorktree(directory, palette);
      else launchAgent(directory, palette);
    },
    [askNewWorktree, launchAgent],
  );
  const { paneIds } = terminalDrawer;
  const mobileShell = useMobileShell({
    getOfficeState,
    paneIds,
    drawer: terminalDrawer,
    focusedAgentId,
    launchAgent: launchIntoDirectory,
  });

  // A launched or resumed agent comes in focused: once its terminal opens (the
  // pane and the active card already switch to it), select its character so
  // the office follows it and its card is tinted, and on the phone slide over
  // to it. Both are async — the server announces agentCreated, then
  // terminalSessionOpened — so the character exists by the time the drawer
  // reports the new pane. Only our own launches and resumes: the office is the
  // app's main screen, so a reload that re-announces live sessions must land
  // on the office.
  const { lastLaunched } = terminalDrawer;
  const { showTerminal: showMobileTerminal, openAgent: openMobileAgent } = mobileShell;
  useEffect(() => {
    if (!lastLaunched) return;
    getOfficeState().selectAndFollow(lastLaunched.agentId);
    if (isMobile) showMobileTerminal();
    // Keyed on the launch alone: a later breakpoint change must not slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastLaunched]);

  const currentMajorMinor = toMajorMinor(extensionVersion);

  const handleWhatsNewDismiss = useCallback(() => {
    transport.send({ type: 'setLastSeenVersion', version: currentMajorMinor });
  }, [currentMajorMinor]);

  // A first run records the version it starts on, so only a later release is
  // announced as an update (VersionIndicator shows nothing while none is seen).
  useEffect(() => {
    if (currentMajorMinor && lastSeenVersion === '' && !officeReadOnly)
      transport.send({ type: 'setLastSeenVersion', version: currentMajorMinor });
  }, [currentMajorMinor, lastSeenVersion, officeReadOnly]);

  const handleOpenChangelog = useCallback(() => {
    setIsChangelogOpen(true);
    transport.send({ type: 'setLastSeenVersion', version: currentMajorMinor });
  }, [currentMajorMinor]);

  const directoryEditor = useDirectoryEditor({
    directories,
    directoryRejection,
    directorySaved,
    areaMappings,
    setAreaMappings,
    getOfficeState,
  });

  const handleToggleDebugMode = useCallback(() => setIsDebugMode((prev) => !prev), []);
  // The agent label setting, changed in Settings: drawn at once, and the
  // server's agentLabelUpdated (to every office) settles it.
  const changeAgentLabel = useCallback(
    (next: AgentLabelSetting) => {
      setAgentLabel(next);
      transport.send({ type: 'setAgentLabel', agentLabel: next });
    },
    [setAgentLabel],
  );

  // Toggle "Display headless as ghosts". setGhostHeadlessAgents also updates the
  // renderer's module copy, so the office redraws on the next frame.
  const handleToggleGhostHeadlessAgents = useCallback(() => {
    const next = !ghostHeadlessAgents;
    setGhostHeadlessAgents(next);
    transport.send({ type: 'setGhostHeadlessAgents', enabled: next });
  }, [ghostHeadlessAgents, setGhostHeadlessAgents]);

  const handleSelectAgent = useCallback((id: number) => {
    transport.send({ type: 'focusAgent', id });
  }, []);

  // The Intro's wire-facing state machine — which asks survive being mooted,
  // when a hooksStatus is this tour's install verdict — lives in useIntroTour
  // (pure reducer in introTourState.ts); the App only wires it to the dialog.
  const {
    intro,
    installFailed,
    installPending,
    onChoice: handleConsentChoice,
    onClose: handleIntroClose,
  } = useIntroTour({ consentRequest, hooksInstalled, hooksStatusSeq, dismissConsentRequest });
  // An office still on its Intro is new here whatever version it last opened
  // on: nothing is announced to it as an update, and the version it meets the
  // Intro on is recorded as seen, so the notice doesn't follow the Intro either.
  const introUnfinished = intro !== null || consentRequest !== null;
  useEffect(() => {
    if (
      introUnfinished &&
      currentMajorMinor &&
      lastSeenVersion !== '' &&
      lastSeenVersion !== currentMajorMinor &&
      !officeReadOnly
    )
      transport.send({ type: 'setLastSeenVersion', version: currentMajorMinor });
  }, [introUnfinished, currentMajorMinor, lastSeenVersion, officeReadOnly]);
  // The Intro's Pixel Office MCP step (after the hooks one, or alone for an
  // office that finished the Intro before it existed) and its Settings rows.
  const officeMcp = useOfficeMcp();
  const dismissOfficeMcpAsk = officeMcp.dismiss;
  // The tutorial: offered at the Intro's end, started again from Settings,
  // its checklist while a run is under way.
  const tutorial = useTutorial();
  // The Intro that is up was asked for (Settings → Replay the Intro): it can
  // be closed at any time and its greeter is one of the cast at random. The
  // first run's cannot, and is always the greeter's own character.
  const [introReplayed, setIntroReplayed] = useState(false);
  // What was on as the Intro's asks arrived (first run, Settings → Replay the
  // Intro): the choices' boxes start there.
  const [introReplay, setIntroReplay] = useState<{
    usage: boolean;
    hooks: boolean;
    mcp: boolean;
  } | null>(null);
  const { expectLaunch } = terminalDrawer;
  const { start: startTutorial } = tutorial;
  const tutorialSteps = useMemo(
    () => ({
      status: tutorial.status,
      rejected: tutorial.rejected,
      onStart: (palette: number) => {
        // The greeter walks to a desk and sits; then the Guide's session starts in
        // that seat, and its terminal opens focused once it joins, like a + launch.
        getOfficeState().handoff.begin((seatId) => {
          expectLaunch();
          startTutorial(palette, seatId);
        });
      },
    }),
    [tutorial.status, tutorial.rejected, expectLaunch, startTutorial],
  );
  // Every way the tour ends closes every ask it may hold.
  const handleTourClose = useCallback(() => {
    handleIntroClose();
    dismissOfficeMcpAsk();
    setIntroReplayed(false);
    setIntroReplay(null);
  }, [handleIntroClose, dismissOfficeMcpAsk]);

  // The Settings surface renders one provider today; its checkbox binds to
  // the Claude row of the per-provider install-state map.
  const claudeHooksInstalled = hooksInstalled['claude'] === true;
  // Every Intro's choices start from what is on as it opens (first run: nothing;
  // a replay's: the machine's settings), so its Continue never turns off what
  // was on without being unticked. Set as its ask arrives, before the dialog
  // mounts (it reads them once).
  if (introReplay === null && (consentRequest !== null || officeMcp.ask !== null)) {
    setIntroReplay({
      usage: usage.status?.installed === true,
      hooks: claudeHooksInstalled,
      mcp: officeMcp.status?.consent === 'granted',
    });
  }
  // The Intro is up: what could take the user out of it mid-way is hidden or
  // inert (the bottom toolbar, the PCs' panels; the canvas locks its own pieces
  // while the greeter stands).
  const introShowing = !!(intro || (officeMcp.ask && !consentRequest));
  // A replayed tour that leaves without its close (its ask mooted under it)
  // takes its "replayed" with it, so a later tour is not taken for one.
  useEffect(() => {
    if (!introShowing) setIntroReplayed(false);
  }, [introShowing]);

  // Mutate Directory→Area mappings locally + send to server. Updates OfficeState in
  // the same tick so a follow-up agentCreated picks up the new mapping.
  const handleAreaMappingChange = useCallback(
    (directoryName: string, areaLabel: string, action: 'add' | 'remove') => {
      const current = areaMappings[directoryName] ?? [];
      let nextLabels: string[];
      if (action === 'add') {
        if (current.includes(areaLabel)) return;
        nextLabels = [...current, areaLabel];
      } else {
        nextLabels = current.filter((l) => l !== areaLabel);
      }
      const next = { ...areaMappings };
      if (nextLabels.length === 0) {
        delete next[directoryName];
      } else {
        next[directoryName] = nextLabels;
      }
      setAreaMappings(next);
      getOfficeState().setAreaMappings(next);
      transport.send({ type: 'saveAreaMappings', mappings: next });
    },
    [areaMappings, setAreaMappings],
  );

  // Toggle global Show Areas — persisted via setShowAreas message; runs server-
  // side through configPersistence.
  const onToggleShowAreas = useCallback(() => {
    const next = !showAreas;
    setShowAreas(next);
    transport.send({ type: 'setShowAreas', enabled: next });
  }, [showAreas, setShowAreas]);

  // When AREA_PAINT is active in the editor, force the overlay on even if the
  // user has toggled Show Areas off globally — they need to see what they're
  // editing. The selected area's overlay is alpha-bumped via activeAreaLabel.
  const isEditingAreas = editor.isEditMode && editorState.activeTool === EditTool.AREA_PAINT;
  const effectiveShowAreas = isEditingAreas || showAreas;
  const activeAreaLabel = isEditingAreas ? editor.selectedAreaLabel : null;

  // e2e: register the component-scoped editor-action drivers + the effective
  // show-areas gate on the test-hooks namespace (module-load installTestHooks
  // can't reach these React callbacks). The action drivers bypass canvas
  // pixel→tile geometry — the handlers still own undo/dirty/rebuild; for specs
  // that drive the real canvas gesture instead, getTileCenter projects a tile
  // to canvas CSS pixels with the renderer's own zoom + pan. Guarded on isE2E.
  useEffect(() => {
    if (!isE2E || typeof window === 'undefined') return;
    const hooks = (window.__pixelAgentsTestHooks ??= {});
    hooks.editorTileAction = (col, row) => editor.handleEditorTileAction(col, row);
    hooks.editorEraseAction = (col, row) => editor.handleEditorEraseAction(col, row);
    hooks.editorDrop = (uid, col, row, duplicate = false) =>
      editor.handleDrop(uid, col, row, { duplicate });
    hooks.getTileCenter = (col, row) => {
      const canvas = document.querySelector(`[data-testid="${OFFICE_CANVAS_TEST_ID}"]`);
      if (!canvas) return null;
      const projection = overlayProjection(
        getOfficeState().getLayout(),
        canvas.getBoundingClientRect(),
        editor.zoom,
        editor.panRef.current,
        window.devicePixelRatio || 1,
      );
      return {
        x: projection.toScreenX((col + 0.5) * TILE_SIZE),
        y: projection.toScreenY((row + 0.5) * TILE_SIZE),
      };
    };
    hooks.getShowAreas = () => effectiveShowAreas;
  }, [
    editor.handleEditorTileAction,
    editor.handleEditorEraseAction,
    editor.handleDrop,
    editor.zoom,
    editor.panRef,
    effectiveShowAreas,
  ]);

  const containerRef = useRef<HTMLDivElement>(null);

  const [editorTickForKeyboard, setEditorTickForKeyboard] = useState(0);
  useEditorKeyboard(
    // the Characters view has its own undo and shortcuts
    editor.isEditMode && !isCharactersOpen,
    editorState,
    editor.handleDeleteSelected,
    editor.handleRotateSelected,
    editor.handleToggleState,
    editor.handleUndo,
    editor.handleRedo,
    useCallback(() => setEditorTickForKeyboard((n) => n + 1), []),
    editor.handleToggleEditMode,
  );

  // A card's ×: an agent's, or a PC shell's (which asks first when a command
  // still runs in it: PcShellCloseDialog).
  const handleCloseAgent = useCallback((id: number) => {
    transport.send({ type: 'closeAgent', id });
  }, []);
  const handleCloseCard = useCallback(
    (card: Card) => {
      if (card.kind === 'pcShell') closePcShell(card.id);
      else handleCloseAgent(card.id);
    },
    [handleCloseAgent],
  );

  const { reveal: revealTerminal } = terminalDrawer;
  const handleClick = useCallback(
    (agentId: number) => {
      // If clicked agent is a sub-agent, focus the parent's terminal instead
      const os = getOfficeState();
      const focusId = os.terminalOwnerOf(agentId);
      transport.send({ type: 'focusAgent', id: focusId });
      // Standalone: focusAgent is a no-op server-side (there's no editor to
      // raise a panel in), so focus is resolved here — reveal the agent's tab
      // (desktop drawer) and slide to the terminal page (mobile). A Teammate
      // without a terminal of its own runs in its Lead's, so it reveals that
      // one (VS Code resolves the same way server-side).
      const leadId = os.characters.get(focusId)?.leadAgentId;
      const terminalId =
        leadId !== undefined && !terminalAgentIds.includes(focusId) ? leadId : focusId;
      if (terminalAgentIds.includes(terminalId)) {
        revealTerminal(terminalId);
        if (isMobile) showMobileTerminal();
      }
    },
    [terminalAgentIds, isMobile, revealTerminal, showMobileTerminal],
  );

  // Desktop card click. A card with a terminal pane is its tab: show that
  // pane and select + follow the character. Without one (VS Code, or a
  // watch-only standalone session) ask the host to raise the agent's own
  // terminal — VS Code shows the editor terminal, standalone has nothing to
  // show — and select its character so the office follows the click.
  const { select: selectTerminal } = terminalDrawer;
  const handleCardSelect = useCallback(
    (card: Card) => {
      if (card.kind === 'pcShell') {
        // Its pane (standalone); else VS Code shows its integrated terminal,
        // and a browser office without one (read-only) has nothing to raise.
        if (paneIds.includes(card.id)) revealTerminal(card.id);
        else if (!isBrowserRuntime) transport.send({ type: 'focusAgent', id: card.id });
        return;
      }
      const agentId = card.id;
      if (paneIds.includes(agentId)) {
        selectTerminal(agentId);
        return;
      }
      transport.send({ type: 'focusAgent', id: agentId });
      getOfficeState().selectAndFollow(agentId);
    },
    [paneIds, selectTerminal, revealTerminal],
  );

  // A running conversation pressed in the desktop sidebar: its agent, as its
  // card would show it (its terminal pane, or focus without one). The phone's
  // menu takes mobileShell.openAgent.
  // The conversation search: open (and where it looks) or null.
  const [conversationSearch, setConversationSearch] = useState<ConversationSearchScope | null>(
    null,
  );

  const openAgentFromSidebar = useCallback(
    (agentId: number) => {
      getOfficeState().selectAndFollow(agentId);
      handleCardSelect({ kind: 'agent', id: agentId });
    },
    [handleCardSelect],
  );

  // Interactive furniture: what a click on a piece opens, and this office's
  // own PC shell shown once it opens (pcShells/usePcShellPanels.ts).
  const { show: showPaneOnDesktop } = terminalDrawer;
  const { openPane: openMobilePane } = mobileShell;
  const pcShellPanels = usePcShellPanels({
    terminalAvailable,
    isBrowser: isBrowserRuntime,
    officeReadOnly,
    openAgent: isMobile ? openMobileAgent : openAgentFromSidebar,
    showPane: isMobile ? openMobilePane : showPaneOnDesktop,
  });
  const { canOpenPanels, directoryChoice } = pcShellPanels;

  const officeState = getOfficeState();

  // Merged set of Directories the Areas dropdown can map: host-contributed ones plus
  // every distinct Directory an agent has run in this session (deduped by name; name
  // is the areaMappings key / seat-bias identity, path is only the React list key).
  const areaDirectories = useMemo(() => {
    const byName = new Map<string, { name: string; path: string }>();
    for (const f of directories) byName.set(f.name, f);
    for (const name of agentDirectoryNames) {
      if (!byName.has(name)) byName.set(name, { name, path: name });
    }
    return [...byName.values()];
  }, [directories, agentDirectoryNames]);

  // The Areas the office defines, offered as a multi-select in the Directory
  // modal. Read straight off the layout (imperative state) on each render, so a
  // layout that loaded — or an Area just added in the editor — is in the list
  // the next time the modal opens.
  const areaLabels = (officeState.getLayout().areas ?? []).map((area) => area.label);

  // Areas authoring is available when the layout already defines areas, or when
  // there is at least one mappable Directory. Decouples the Areas UI from VS Code
  // multi-root workspaces (fixes single-root VS Code AND standalone, where
  // directories is always empty).
  const areasAvailable =
    (officeState.getLayout().areas?.length ?? 0) > 0 || areaDirectories.length > 0;

  // Export Layout writes the layout on screen, unsaved changes included.
  const getLayoutOnScreen = useCallback(() => getOfficeState().getLayout(), []);

  const handleImportLayout = useCallback(
    (file: File) => {
      // Browser-native import (standalone): read + validate + apply directly,
      // bypassing the layoutLoaded message whose dirty guard would skip it.
      if (
        isEditDirty() &&
        !window.confirm('Replace the current layout? Unsaved edits will be lost.')
      ) {
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = JSON.parse(String(reader.result)) as Record<string, unknown>;
          // Match the VS Code guard, plus the furniture-array check VS Code omits
          // (migrate + rebuild iterate furniture and would throw on a non-array).
          if (
            imported.version !== 1 ||
            !Array.isArray(imported.tiles) ||
            !Array.isArray(imported.furniture)
          ) {
            window.alert('Invalid layout file.');
            return;
          }
          const migrated = migrateLayoutColors(imported as unknown as OfficeLayout);
          getOfficeState().rebuildFromLayout(migrated);
          editor.setLastSavedLayout(migrated);
          transport.send({
            type: 'saveLayout',
            layout: migrated as unknown as Record<string, unknown>,
          });
          editor.markClean();
        } catch {
          window.alert('Failed to read or parse layout file.');
        }
      };
      reader.readAsText(file);
    },
    [isEditDirty, editor],
  );

  // Force dependency on editorTickForKeyboard to propagate keyboard-triggered re-renders
  void editorTickForKeyboard;

  // Show "Press R to rotate" hint when a rotatable item is selected or being placed
  const showRotateHint =
    editor.isEditMode &&
    (() => {
      if (editorState.selectedFurnitureUid) {
        const item = officeState
          .getLayout()
          .furniture.find((f) => f.uid === editorState.selectedFurnitureUid);
        if (item && isRotatable(item.type)) return true;
      }
      if (
        editorState.activeTool === EditTool.FURNITURE_PLACE &&
        isRotatable(editorState.placingType)
      ) {
        return true;
      }
      return false;
    })();

  if (!layoutReady) {
    return <LoadingScene />;
  }

  // The office region is shared by both shells: desktop mounts it as the
  // flexing left half of the split view (the terminal panel docks beside it);
  // mobile mounts it as the first page of the sliding track. containerRef
  // (ToolOverlay geometry) rides along either way.
  const officeRegion = (
    <div
      ref={containerRef}
      className={`relative h-full overflow-hidden ${isMobile ? 'w-full' : 'flex-1 min-w-0'}`}
    >
      <OfficeCanvas
        officeState={officeState}
        onClick={handleClick}
        isEditMode={editor.isEditMode}
        editorState={editorState}
        onEditorTileAction={editor.handleEditorTileAction}
        onEditorEraseAction={editor.handleEditorEraseAction}
        onEditorSelectionChange={editor.handleEditorSelectionChange}
        onDeleteSelected={editor.handleDeleteSelected}
        onRotateSelected={editor.handleRotateSelected}
        onDrop={editor.handleDrop}
        editorTick={editor.editorTick}
        zoom={editor.zoom}
        onZoomChange={editor.handleZoomChange}
        panRef={editor.panRef}
        showAreas={effectiveShowAreas}
        activeAreaLabel={activeAreaLabel}
        tapSelectsFirst={isMobile}
        readOnly={!canOpenPanels}
        onPieceClick={pcShellPanels.onPieceClick}
      />

      {!isDebugMode ? (
        <>
          {/* Mobile: pinch replaces the zoom buttons, and the toolbar's
                jobs move to the card bar (+) and the floating Settings button. */}
          {isMobile ? (
            <MobileZoomLevel zoom={editor.zoom} />
          ) : (
            <ZoomControls
              zoom={editor.zoom}
              onZoomChange={editor.handleZoomChange}
              sidebar={hasSidebar ? { open: sidebar.open, onToggle: sidebar.toggle } : undefined}
            />
          )}

          {/* The provider's plan usage, top-left (Settings → Usage Bars). */}
          {usage.status?.installed && showUsageBars && (
            <UsageBars
              limits={usage.limits}
              providerName={usage.status.providerName}
              mobile={isMobile}
            />
          )}

          {/* The tutorial's quest log, top-right (clear of the desktop card
              bar, which overlaps the office's right edge), while a run is under way. */}
          {tutorial.status?.run && !officeReadOnly && (
            <TutorialPanel
              run={tutorial.status.run}
              onSkip={tutorial.skip}
              onQuit={tutorial.quit}
              rightInset={isMobile || isDebugMode ? 0 : TERMINAL_SIDEBAR_WIDTH_PX}
              top={CARD_BAR_TOP_PX}
            />
          )}

          {/* Vignette overlay */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{ background: 'var(--vignette)' }}
          />

          {editor.isEditMode && editor.isDirty && (
            <EditActionBar editor={editor} editorState={editorState} />
          )}
          {editor.isEditMode && !editor.isDirty && <AgentEditUndoBar edits={agentLayoutEdits} />}

          {showRotateHint && (
            <div
              className="absolute left-1/2 -translate-x-1/2 z-11 bg-accent-bright text-white text-sm py-3 px-8 rounded-none border-2 border-accent shadow-pixel pointer-events-none whitespace-nowrap"
              style={{ top: editor.isDirty ? 64 : 8 }}
            >
              Rotate (R)
            </div>
          )}

          {editorPanel.mounted &&
            (() => {
              const selUid = editorState.selectedFurnitureUid;
              const selColor = selUid
                ? (officeState.getLayout().furniture.find((f) => f.uid === selUid)?.color ?? null)
                : null;
              return (
                <EditorToolbar
                  className={popClass(editorPanel.closing)}
                  activeTool={editorState.activeTool}
                  selectedTileType={editorState.selectedTileType}
                  selectedFurnitureType={editorState.placingType}
                  selectedFurnitureUid={selUid}
                  selectedFurnitureColor={selColor}
                  floorColor={editorState.floorColor}
                  wallColor={editorState.wallColor}
                  selectedWallSet={editorState.selectedWallSet}
                  pickedSectionTiles={editorState.section?.tiles.length ?? 0}
                  onToolChange={editor.handleToolChange}
                  onTileTypeChange={editor.handleTileTypeChange}
                  onFloorColorChange={editor.handleFloorColorChange}
                  onWallColorChange={editor.handleWallColorChange}
                  onWallSetChange={editor.handleWallSetChange}
                  onSelectedFurnitureColorChange={editor.handleSelectedFurnitureColorChange}
                  pickedFurnitureColor={editorState.pickedFurnitureColor}
                  onPickedFurnitureColorChange={editor.handlePickedFurnitureColorChange}
                  onColorPickToggle={editor.handleColorPickToggle}
                  onFurnitureTypeChange={editor.handleFurnitureTypeChange}
                  loadedAssets={loadedAssets}
                  activePetTypes={officeState.getActivePetTypes()}
                  petCount={getPetCount()}
                  onPetToggle={editor.handlePetToggle}
                  carpetVariant={editor.carpetVariant}
                  carpetColor={editor.carpetColor}
                  carpetAccentColor={editor.carpetAccentColor}
                  onCarpetVariantChange={editor.handleCarpetVariantChange}
                  onCarpetColorChange={editor.handleCarpetColorChange}
                  onCarpetAccentColorChange={editor.handleCarpetAccentColorChange}
                  areas={officeState.getLayout().areas ?? []}
                  selectedAreaLabel={editor.selectedAreaLabel}
                  directories={areaDirectories}
                  areasAvailable={areasAvailable}
                  areaMappings={areaMappings}
                  onSelectArea={editor.handleSelectArea}
                  onAddArea={editor.handleAddArea}
                  onRemoveArea={editor.handleRemoveArea}
                  onRenameArea={editor.handleRenameArea}
                  onAreaColorChange={editor.handleAreaColorChange}
                  onAreaMappingChange={handleAreaMappingChange}
                  getLayout={getLayoutOnScreen}
                  onImportLayout={handleImportLayout}
                />
              );
            })()}

          {/* The office's own layer: the characters' labels and bubbles stack
              among themselves (OVERLAY_*_Z_INDEX) inside this box, which sits
              at z 0 — so every piece of UI over the office (zoom buttons,
              toolbar, cards, editor panels) always draws above them. */}
          <div className="absolute inset-0 z-0 pointer-events-none">
            <ToolOverlay
              officeState={officeState}
              agents={agents}
              agentTools={agentTools}
              subagentTools={subagentTools}
              subagentCharacters={subagentCharacters}
              containerRef={containerRef}
              zoom={editor.zoom}
              panRef={editor.panRef}
              onCloseAgent={handleCloseAgent}
              agentLabel={agentLabel}
              editing={editor.isEditMode}
              characterNameOf={characterNameOf}
            />
            <FurnitureLabel
              officeState={officeState}
              containerRef={containerRef}
              zoom={editor.zoom}
              panRef={editor.panRef}
              readOnly={!canOpenPanels || introShowing}
              // The Directory selector stands where the label would.
              hidden={directoryChoice !== null}
              // Shown at rest where agents' labels are (in any status).
              alwaysShow={
                agentLabel.resting.statuses.length > 0 &&
                agentLabel.resting.parts.length > 0 &&
                !editor.isEditMode
              }
              onCloseShell={canOpenPanels ? closePcShell : undefined}
            />
            {directoryChoice && canOpenPanels && !editor.isEditMode && (
              <PcDirectorySelector
                choice={directoryChoice}
                officeState={officeState}
                containerRef={containerRef}
                zoom={editor.zoom}
                panRef={editor.panRef}
                onChoose={pcShellPanels.chooseDirectory}
                onClose={pcShellPanels.closeDirectoryChoice}
              />
            )}
          </div>
        </>
      ) : (
        <DebugView
          agents={agents}
          selectedAgent={selectedAgent}
          agentTools={agentTools}
          agentStatuses={agentStatuses}
          subagentTools={subagentTools}
          officeState={officeState}
          onSelectAgent={handleSelectAgent}
        />
      )}

      {officeReadOnly && (
        <div className="absolute mobile-safe-top left-1/2 -translate-x-1/2 z-10 text-sm text-text-muted pointer-events-none select-none whitespace-nowrap">
          View only
        </div>
      )}

      {/* A read-only office gets no toolbar: launching, layout editing and every
          setting would be refused by the server anyway. */}
      {!isMobile && !officeReadOnly && !introShowing && (
        <BottomToolbar
          isEditMode={editor.isEditMode}
          onToggleEditMode={editor.handleToggleEditMode}
          isSettingsOpen={isSettingsOpen}
          onToggleSettings={() => setIsSettingsOpen((v) => !v)}
          // Where there is a conversation sidebar, Settings lives only at its
          // foot (shut, it is one click away), never also in the toolbar.
          showSettings={!hasSidebar}
          isCharactersOpen={isCharactersOpen}
          onOpenCharacters={openCharacters}
          directories={directories}
          onAddDirectory={directoryEditor.add}
          onEditDirectory={directoryEditor.edit}
          terminalAvailable={terminalAvailable}
          terminalUnavailableReason={terminalUnavailableReason}
          onLaunch={launchIntoDirectory}
        />
      )}

      {/* Mobile: the menu button floats top-left; the menu holds the recent
            conversations and Settings (the layout editor stays desktop-only —
            its tools are drag/hover-driven). The roster opens from the arrow
            on the + card (MobileAgentBar). */}
      {isMobile && !isDebugMode && !officeReadOnly && (
        <MobileMenuButton active={menu.open} onClick={menu.show} />
      )}

      {/* The office radio: bottom-right, centred on a phone (the version label sits above it). */}
      {!isDebugMode && <MusicPlayer mobile={isMobile} />}

      <VersionIndicator
        currentVersion={extensionVersion}
        lastSeenVersion={lastSeenVersion}
        hideUpdateNotice={officeReadOnly || introUnfinished}
        onDismiss={handleWhatsNewDismiss}
        onOpenChangelog={handleOpenChangelog}
      />

      {/* A hooks ask still on its way into `intro` (useIntroTour takes it a
          render later) holds the MCP step back, so the tour opens on its
          first step rather than on the MCP step alone. */}
      {introShowing && (
        <IntroDialog
          officeState={officeState}
          hooksAsk={intro}
          mcpAsk={officeMcp.ask}
          onMcpChoice={officeMcp.answer}
          containerRef={containerRef}
          zoom={editor.zoom}
          panRef={editor.panRef}
          installFailed={installFailed}
          installPending={installPending}
          onChoice={handleConsentChoice}
          onClose={handleTourClose}
          tutorial={tutorialSteps}
          replay={introReplay ?? undefined}
          replayed={introReplayed}
          escapeSuppressed={
            isSettingsOpen ||
            isCharactersOpen ||
            isChangelogOpen ||
            showMigrationNotice ||
            editor.isEditMode
          }
        />
      )}

      <ConnectionIndicator />
    </div>
  );

  return (
    // Desktop: split view — the office region flexes to fill the space left of
    // the terminal panel. Mobile: a column — the sliding office/terminal track
    // on top, the agent-card bar pinned along the bottom.
    <div
      className={`w-full h-full relative overflow-hidden flex ${isMobile ? 'flex-col' : ''}`}
      style={
        isMobile && keyboard.clampHeight !== null ? { height: keyboard.clampHeight } : undefined
      }
    >
      {isMobile ? (
        <MobileShell
          office={officeRegion}
          shell={mobileShell}
          drawer={terminalDrawer}
          cards={cards}
          paneIds={paneIds}
          focusedAgentId={focusedAgentId}
          terminalAvailable={terminalAvailable}
          terminalUnavailableReason={terminalUnavailableReason}
          directories={directories}
          onAddDirectory={directoryEditor.add}
          onEditDirectory={directoryEditor.edit}
          onCloseCard={handleCloseCard}
          onReorder={officeReadOnly ? undefined : saveCardOrder}
          onOpenCharacters={officeReadOnly ? undefined : openCharacters}
          keyboardOpen={keyboard.keyboardOpen}
          menuSwipe={officeReadOnly ? undefined : menu.swipe}
        />
      ) : (
        <>
          {hasSidebar && (
            <ConversationSidebar
              open={sidebar.open}
              onResume={resumeAndFocus}
              onOpenAgent={openAgentFromSidebar}
              statusFor={terminalDrawer.statusFor}
              isSettingsOpen={isSettingsOpen}
              onToggleSettings={() => setIsSettingsOpen((v) => !v)}
              worktrees={officeReadOnly ? undefined : worktreesListing}
              onSearch={setConversationSearch}
              onAddDirectory={officeReadOnly ? undefined : directoryEditor.add}
            />
          )}

          {officeRegion}

          {/* The same cards, in the same order, as the phone's bar: every
              main agent, external sessions included. A card with a terminal
              pane is its tab (standalone); any other raises the agent's
              editor terminal where there is one (VS Code) and selects its
              character. */}
          {!(isDebugMode && !terminalAvailable) && (
            <AgentCardBar
              cards={cards}
              activeAgentId={terminalAvailable ? terminalDrawer.shownAgentId : null}
              focusedAgentId={focusedAgentId}
              getAppearance={terminalDrawer.getAppearance}
              statusFor={terminalDrawer.statusFor}
              onSelect={handleCardSelect}
              onClose={handleCloseCard}
              onReorder={officeReadOnly ? undefined : saveCardOrder}
              trailing={
                terminalAvailable && paneIds.length > 0 ? (
                  <TerminalHideRibbon shown={terminalDrawer.isOpen} onHide={terminalDrawer.close} />
                ) : undefined
              }
            />
          )}

          {/* Standalone with a terminal: terminalAvailable is only ever true when
              the server reports a working PTY to a tokened session, which VS
              Code's surface never does. In flow as a flex sibling so the office
              region reflows beside it instead of being overlaid. */}
          {terminalAvailable && (
            <TerminalDrawer
              agentIds={paneIds}
              shownAgentId={terminalDrawer.shownAgentId}
              isOpen={terminalDrawer.isOpen}
              widthPx={terminalDrawer.widthPx}
              onResizeStart={terminalDrawer.onResizeStart}
              onStatusChange={terminalDrawer.onStatusChange}
            />
          )}
        </>
      )}

      {/* Rendered at the composition root, not inside a launch surface: the
          drawer that opens it lives in BottomToolbar on desktop and
          MobileAgentBar on mobile, and both close as soon as it appears. */}
      <DirectoryModal
        isOpen={directoryEditor.modal.open}
        editing={directoryEditor.modal.editing}
        error={directoryEditor.error}
        suggestions={directorySuggestions}
        areas={areaLabels}
        assignedAreas={directoryEditor.assignedAreas}
        onSubmit={directoryEditor.submit}
        onDelete={directoryEditor.remove}
        onClose={directoryEditor.close}
      />
      <NewWorktreeModal
        directory={newWorktree.asking?.directory ?? null}
        options={newWorktree.asking?.options ?? null}
        onSubmit={newWorktree.submit}
        onClose={newWorktree.close}
      />
      <WorktreeRejectedModal rejection={worktreeRejection} onClose={dismissWorktreeRejection} />
      {/* A Worktree its agent left with uncommitted changes: asked in every
          privileged office, both shells (read-only offices are never sent
          any, and the server refuses their answers). */}
      {!officeReadOnly && (
        <WorktreeDecisionDialog
          worktreesByDirectory={worktreesByDirectory}
          directories={directories}
          error={worktreeDecisionError}
        />
      )}
      {/* This office's × on an agent with uncommitted Worktree files: asked
          before the agent is stopped. */}
      <CloseAgentQuestionDialog
        question={agentCloseQuestion}
        directories={directories}
        onDone={clearAgentCloseQuestion}
      />
      {/* This office's × on a PC shell with a command still running in it. */}
      <PcShellCloseDialog />
      <PcShellRejectedModal />

      <ChangelogModal
        isOpen={isChangelogOpen}
        onClose={() => setIsChangelogOpen(false)}
        currentVersion={extensionVersion}
      />

      {isMobile && !officeReadOnly && (
        <MobileMenu
          open={menu.open}
          onOpen={menu.show}
          onClose={menu.close}
          swipeRef={menu.swipe}
          onOpenSettings={() => setIsSettingsOpen(true)}
          showConversations={terminalAvailable}
          onResume={resumeAndFocus}
          onOpenAgent={mobileShell.openAgent}
          statusFor={terminalDrawer.statusFor}
          worktrees={worktreesListing}
          onSearch={setConversationSearch}
          onAddDirectory={directoryEditor.add}
        />
      )}

      {/* Every conversation, searched (the sidebar's search field, "See all"). */}
      <ConversationSearch
        scope={conversationSearch}
        onClose={() => setConversationSearch(null)}
        onResume={(sessionId, directoryPath) => {
          resumeAndFocus(sessionId, directoryPath);
          if (isMobile) menu.close();
        }}
        onOpenAgent={(agentId) => {
          if (isMobile) {
            mobileShell.openAgent(agentId);
            menu.close();
          } else {
            openAgentFromSidebar(agentId);
          }
        }}
        statusFor={terminalDrawer.statusFor}
        roomy={isMobile}
      />

      {isCharactersOpen && !officeReadOnly && (
        <CharactersView phone={isMobile} onClose={closeCharacters} />
      )}

      {/* A read-only office has no Settings: every change would be refused. */}
      {!officeReadOnly && (
        <SettingsWindow
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          env={{
            general: {
              showAreas: areasAvailable ? { on: showAreas, toggle: onToggleShowAreas } : null,
              watchAllSessions: {
                on: watchAllSessions,
                toggle: () => {
                  const newVal = !watchAllSessions;
                  setWatchAllSessions(newVal);
                  transport.send({ type: 'setWatchAllSessions', enabled: newVal });
                },
              },
              ghostHeadlessAgents: officeRunsTerminals(terminalAvailable)
                ? { on: ghostHeadlessAgents, toggle: handleToggleGhostHeadlessAgents }
                : null,
              showHostDirectories: {
                on: showHostDirectories,
                toggle: () => {
                  const newVal = !showHostDirectories;
                  setShowHostDirectories(newVal);
                  transport.send({ type: 'setShowHostDirectories', enabled: newVal });
                },
              },
            },
            agents: {
              permissionMode: {
                mode: permissionMode,
                offered: offeredPermissionModes,
                choose: (mode) => {
                  setPermissionMode(mode);
                  transport.send({ type: 'setPermissionMode', mode });
                },
              },
              uploadDirectory: terminalAvailable ? uploadDirectory : null,
              agentLabel: { setting: agentLabel, change: changeAgentLabel },
            },
            provider: {
              hooksInstalled: claudeHooksInstalled,
              hooksStatusSeq: hooksStatusSeq['claude'] ?? 0,
              hooksDisclosure: hooksDisclosure['claude'] ?? null,
              setHooksEnabled: (enabled) => {
                // Sets the DISPLAYED state (actual install), not the preference: when the two disagree — preference
                // on, nothing installed while consent is pending — toggling the preference would turn hooks OFF for a
                // user asking for ON. No optimistic local update either; both backends answer with the truthful
                // hooksStatus the switch renders, so it lands correct instead of flickering when an install fails.
                // Nothing sends until the provider's row has arrived.
                if (!Object.hasOwn(hooksInstalled, 'claude')) return false;
                transport.send({ type: 'setHooksEnabled', providerId: 'claude', enabled });
                return true;
              },
            },
            externalAssets: { directories: externalAssetDirectories },
            help: {
              replayIntro: !introUnfinished
                ? () => {
                    setIntroReplayed(true);
                    transport.send({ type: 'replayIntro' });
                  }
                : undefined,
              // No ask and no greeter: the Guide joins seated, as any agent
              // does, and its terminal opens focused like a + launch.
              tutorial: tutorial.status && {
                status: tutorial.status,
                rejected: tutorial.rejected,
                start: () => {
                  expectLaunch();
                  startTutorial(replayPalette(castStore.getState().profiles, Math.random()));
                },
              },
              debugView: { on: isDebugMode, toggle: handleToggleDebugMode },
            },
            about: { version: extensionVersion },
          }}
        />
      )}

      {showMigrationNotice && (
        <MigrationNotice onDismiss={() => setMigrationNoticeDismissed(true)} />
      )}
    </div>
  );
}

export default App;
