import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CHARACTER_PROFILES } from '../../core/src/defaultCharacterProfiles.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import {
  type AssetCache,
  type ClientMessageContext,
  handleClientMessage,
} from '../src/clientMessageHandler.js';
import { getHooksEnabled, readConfig, setHooksEnabled } from '../src/configPersistence.js';
import { MAX_CHARACTER_REPEAT, TERMINAL_REQUIRES_TOKEN_REASON } from '../src/constants.js';
import { FileStateAdapter } from '../src/fileStateAdapter.js';
import { getPaletteCount, setExternalCharacterCount } from '../src/paletteAssigner.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { CLAUDE_HOOK_EVENTS } from '../src/providers/hook/claude/constants.js';
import type { IPty, PtyModule } from '../src/terminal/ptyModule.js';
import { PtySessionManager } from '../src/terminal/ptySessionManager.js';
import type { AgentState } from '../src/types.js';
import { removeTempDir } from './helpers/removeTempDir.js';

/** Let the setHooksEnabled dispatch's async chain (side effect →
 *  areHooksInstalled → persist → send) run to completion. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

function createTestAgent(overrides: Partial<AgentState> = {}): AgentState {
  return {
    id: 1,
    sessionId: 'sess-1',
    terminalRef: undefined,
    isExternal: false,
    projectDir: '/test',
    jsonlFile: '/test/session.jsonl',
    fileOffset: 0,
    lineBuffer: '',
    activeToolIds: new Set(),
    activeToolStatuses: new Map(),
    activeToolNames: new Map(),
    activeSubagentToolIds: new Map(),
    activeSubagentToolNames: new Map(),
    backgroundSpawns: new Map(),
    isWaiting: false,
    permissionSent: false,
    hadToolsInTurn: false,
    lastDataAt: 0,
    linesProcessed: 0,
    seenUnknownRecordTypes: new Set(),
    hookDelivered: false,
    contextTokens: 0,
    maxContextTokens: 200_000,
    ...overrides,
  } as AgentState;
}

/**
 * These tests exercise the area-related dispatch branches and the load-order
 * invariant in handleWebviewReady. They isolate the on-disk config + state
 * files by redirecting $HOME to a fresh temp dir for every test, so the
 * standalone adapter writes its config.json there.
 */
describe('clientMessageHandler: areas + carpet wire ordering', () => {
  let tempHome: string;
  let originalHome: string | undefined;
  let store: AgentStateStore;
  let sent: Array<Record<string, unknown>>;
  let ctx: ClientMessageContext;

  // Tokened by default: these suites pin what a message DOES; the read-only
  // gate for untokened clients has its own suite below.
  function freshCtx(cache: AssetCache | null = null): ClientMessageContext {
    return { store, cache, privileged: true };
  }

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-cmh-test-'));
    originalHome = process.env.HOME;
    process.env.HOME = tempHome;

    store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    sent = [];
    ctx = freshCtx();
  });

  afterEach(() => {
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
    store.dispose();
    removeTempDir(tempHome);
  });

  // ── saveAreaMappings ─────────────────────────────────────────

  describe('saveAreaMappings', () => {
    it('persists a valid mapping payload to cfg.standalone.areaMappings', () => {
      handleClientMessage(
        {
          type: 'saveAreaMappings',
          mappings: { frontend: ['Engineering'], design: ['Engineering', 'Design'] },
        },
        (m) => sent.push(m),
        ctx,
      );

      const cfg = readConfig();
      expect(cfg.standalone.areaMappings).toEqual({
        frontend: ['Engineering'],
        design: ['Engineering', 'Design'],
      });
    });

    it('is a no-op when mappings is missing or not an object', () => {
      handleClientMessage({ type: 'saveAreaMappings' }, (m) => sent.push(m), ctx);
      handleClientMessage(
        { type: 'saveAreaMappings', mappings: 'not-an-object' },
        (m) => sent.push(m),
        ctx,
      );

      const cfg = readConfig();
      expect(cfg.standalone.areaMappings).toEqual({});
    });

    it('does not leak into the vscode namespace', () => {
      handleClientMessage(
        { type: 'saveAreaMappings', mappings: { frontend: ['Engineering'] } },
        (m) => sent.push(m),
        ctx,
      );

      const cfg = readConfig();
      expect(cfg.standalone.areaMappings).toEqual({ frontend: ['Engineering'] });
      expect(cfg.vscode.areaMappings).toEqual({});
    });
  });

  // ── setShowAreas ─────────────────────────────────────────────

  describe('setShowAreas', () => {
    it('persists the boolean via the adapter (standalone namespace)', () => {
      handleClientMessage({ type: 'setShowAreas', enabled: true }, (m) => sent.push(m), ctx);

      const adapter = store.getAdapter()!;
      expect(adapter.getSetting('pixel-agents.showAreas', false)).toBe(true);

      handleClientMessage({ type: 'setShowAreas', enabled: false }, (m) => sent.push(m), ctx);
      expect(adapter.getSetting('pixel-agents.showAreas', true)).toBe(false);
    });
  });

  // ── setGhostHeadlessAgents ───────────────────────────────────

  describe('setGhostHeadlessAgents', () => {
    it('persists in the standalone namespace and comes back in the next settings snapshot', () => {
      handleClientMessage(
        { type: 'setGhostHeadlessAgents', enabled: true },
        (m) => sent.push(m),
        ctx,
      );

      const cfg = readConfig();
      expect(cfg.standalone.ghostHeadlessAgents).toBe(true);
      expect(cfg.vscode.ghostHeadlessAgents).toBe(false);

      // A reload (or another office on this server) asks again and is told.
      sent = [];
      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);
      expect(sent).toContainEqual(
        expect.objectContaining({ type: 'settingsLoaded', ghostHeadlessAgents: true }),
      );
    });
  });

  // ── hooksStatus (actual install state, not the hooksEnabled setting) ──

  describe('hooksStatus', () => {
    it('webviewReady reports installed: false when no hooks are in settings.json', async () => {
      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);
      // The provider check is async; the message lands after the sync handshake.
      await new Promise((r) => setTimeout(r, 0));

      const status = sent.find((m) => m.type === 'hooksStatus');
      expect(status).toMatchObject({ type: 'hooksStatus', providerId: 'claude', installed: false });
    });

    it('setHooksEnabled reports the actual outcome after the side effect settles', async () => {
      let sideEffectRan = false;
      ctx.privileged = true;
      ctx.onSetHooksEnabled = async () => {
        sideEffectRan = true;
      };
      handleClientMessage(
        { type: 'setHooksEnabled', providerId: 'claude', enabled: true },
        (m) => sent.push(m),
        ctx,
      );
      await settle();

      expect(sideEffectRan).toBe(true);
      // The side effect installed nothing (stub), so the truthful answer is false
      // even though the user just toggled the setting ON.
      const status = sent.find((m) => m.type === 'hooksStatus');
      expect(status).toMatchObject({ type: 'hooksStatus', providerId: 'claude', installed: false });
    });
  });

  // ── setHooksEnabled: preference vs reality ───────────────────

  describe('setHooksEnabled persistence', () => {
    /** Put our command on every installed event, as a real install would. */
    function seedInstalledHooks(): void {
      const command = `node "${path.join(tempHome, '.pixel-agents', 'hooks', 'claude-hook.js')}"`;
      const entry = { matcher: '', hooks: [{ type: 'command', command, timeout: 5 }] };
      fs.mkdirSync(path.join(tempHome, '.claude'), { recursive: true });
      fs.writeFileSync(
        path.join(tempHome, '.claude', 'settings.json'),
        JSON.stringify({
          hooks: Object.fromEntries(CLAUDE_HOOK_EVENTS.map((e) => [e, [entry]])),
        }),
      );
    }

    // THE stranding bug: the preference was written BEFORE the uninstall, so a
    // failed removal left the entries on disk and still firing while the
    // persisted hooks-off made the next startup skip the consent/install path
    // entirely — never asked again, no route left to remove them.
    it('does not persist hooks-off when the uninstall failed', async () => {
      seedInstalledHooks();
      ctx.privileged = true;
      ctx.onSetHooksEnabled = () => {
        /* the uninstall failed: settings.json still carries our entries */
      };

      handleClientMessage(
        { type: 'setHooksEnabled', providerId: 'claude', enabled: false },
        (m) => sent.push(m),
        ctx,
      );
      await settle();

      // The preference still says ON, so the next startup re-runs the install
      // path and the user keeps a way to turn hooks off.
      expect(getHooksEnabled('claude')).toBe(true);
      // ...and the checkbox is told the truth: they are still installed.
      expect(sent.find((m) => m.type === 'hooksStatus')).toMatchObject({
        type: 'hooksStatus',
        providerId: 'claude',
        installed: true,
      });
    });

    // The mirror case: an install that did not happen must not persist ON.
    it('does not persist hooks-on when the install failed', async () => {
      setHooksEnabled('claude', false);
      ctx.privileged = true;
      ctx.onSetHooksEnabled = () => {
        /* the install failed: settings.json stays empty */
      };

      handleClientMessage(
        { type: 'setHooksEnabled', providerId: 'claude', enabled: true },
        (m) => sent.push(m),
        ctx,
      );
      await settle();

      expect(getHooksEnabled('claude')).toBe(false);
    });

    // The happy path still persists, or the toggle would do nothing at all.
    it('persists the preference when the outcome matches the request', async () => {
      ctx.privileged = true;
      ctx.onSetHooksEnabled = () => seedInstalledHooks();

      handleClientMessage(
        { type: 'setHooksEnabled', providerId: 'claude', enabled: true },
        (m) => sent.push(m),
        ctx,
      );
      await settle();

      expect(getHooksEnabled('claude')).toBe(true);
      expect(sent.find((m) => m.type === 'hooksStatus')).toMatchObject({
        type: 'hooksStatus',
        providerId: 'claude',
        installed: true,
      });
    });

    // A non-local client (LAN peer, rebound page) never reaches the side effect
    // at all: granting consent to modify ~/.claude/settings.json is not a
    // decision a remote peer gets to make. See httpServerWs.test.ts.
    it('ignores the toggle entirely when the client is not privileged', async () => {
      let sideEffectRan = false;
      ctx.privileged = false;
      ctx.onSetHooksEnabled = () => {
        sideEffectRan = true;
      };

      handleClientMessage(
        { type: 'setHooksEnabled', providerId: 'claude', enabled: true },
        (m) => sent.push(m),
        ctx,
      );
      await settle();

      expect(sideEffectRan).toBe(false);
      expect(getHooksEnabled('claude')).toBe(true);
      // It still hears the truth, so a LAN viewer's checkbox shows reality
      // rather than appearing to have worked.
      expect(sent.find((m) => m.type === 'hooksStatus')).toMatchObject({
        type: 'hooksStatus',
        providerId: 'claude',
        installed: false,
      });
    });
  });

  // ── handleWebviewReady ordering ──────────────────────────────

  describe('handleWebviewReady ordering', () => {
    it('emits settingsLoaded with showAreas before areaMappingsLoaded before existingAgents', () => {
      // Seed config so the assertion proves the values round-trip via the
      // dispatch rather than just relying on hard-coded defaults.
      handleClientMessage({ type: 'setShowAreas', enabled: true }, (m) => sent.push(m), ctx);
      handleClientMessage(
        { type: 'saveAreaMappings', mappings: { frontend: ['Engineering'] } },
        (m) => sent.push(m),
        ctx,
      );
      sent = [];

      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);

      const types = sent.map((m) => m.type);

      const iSettings = types.indexOf('settingsLoaded');
      const iAreaMappings = types.indexOf('areaMappingsLoaded');
      const iExistingAgents = types.indexOf('existingAgents');

      expect(iSettings).toBeGreaterThanOrEqual(0);
      expect(iAreaMappings).toBeGreaterThanOrEqual(0);
      expect(iExistingAgents).toBeGreaterThanOrEqual(0);
      expect(iSettings).toBeLessThan(iAreaMappings);
      expect(iAreaMappings).toBeLessThan(iExistingAgents);

      const settings = sent[iSettings] as { showAreas?: boolean };
      expect(settings.showAreas).toBe(true);

      const mappings = sent[iAreaMappings] as { mappings?: Record<string, string[]> };
      expect(mappings.mappings).toEqual({ frontend: ['Engineering'] });
    });

    it('emits layoutLoaded after existingAgents so buffered agents materialize', () => {
      // The webview buffers agents from existingAgents and only materializes
      // them on the next layoutLoaded. If layout arrives first, a client
      // connecting after agents were created never renders their characters.
      store.set(1, createTestAgent({ id: 1 }));

      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);

      const types = sent.map((m) => m.type);
      const iExistingAgents = types.indexOf('existingAgents');
      const iLayout = types.indexOf('layoutLoaded');

      expect(iExistingAgents).toBeGreaterThanOrEqual(0);
      expect(iLayout).toBeGreaterThanOrEqual(0);
      expect(iExistingAgents).toBeLessThan(iLayout);

      const existing = sent[iExistingAgents] as { agents?: number[] };
      expect(existing.agents).toEqual([1]);
    });

    it('replays agent activity after layoutLoaded so it lands on real characters', () => {
      // Two things at once, both invisible to the helper's own unit tests:
      // that handleWebviewReady calls the replay at all, and that it runs AFTER
      // layoutLoaded. The characters the replay targets only exist once the
      // layout flush creates them, so an earlier replay is silently dropped and
      // a reconnecting client shows a working agent as Idle.
      store.set(1, createTestAgent({ id: 1, isWaiting: true }));

      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);

      const types = sent.map((m) => m.type);
      const iLayout = types.indexOf('layoutLoaded');
      const iStatus = types.indexOf('agentStatus');

      expect(iLayout).toBeGreaterThanOrEqual(0);
      expect(iStatus).toBeGreaterThanOrEqual(0);
      expect(iLayout).toBeLessThan(iStatus);

      expect(sent[iStatus]).toMatchObject({ type: 'agentStatus', id: 1, status: 'waiting' });
    });

    it('emits carpetTilesLoaded after wallTilesLoaded when both are present in the cache', () => {
      // Hex placeholders are test fixtures, not UI tokens — disable the
      // centralized-color rule just for this cache literal.
      /* eslint-disable pixel-agents/no-inline-colors */
      const cache: AssetCache = {
        characters: { characters: [] },
        pets: null,
        floorTiles: [[['#000000']]],
        wallTiles: [[[['#aabbcc']]]],
        carpetTiles: [[[['#112233']]]],
        furniture: null,
        defaultLayout: null,
      };
      /* eslint-enable pixel-agents/no-inline-colors */
      ctx = freshCtx(cache);

      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);

      const types = sent.map((m) => m.type);
      const iWalls = types.indexOf('wallTilesLoaded');
      const iCarpets = types.indexOf('carpetTilesLoaded');

      expect(iWalls).toBeGreaterThanOrEqual(0);
      expect(iCarpets).toBeGreaterThanOrEqual(0);
      expect(iWalls).toBeLessThan(iCarpets);
    });

    it('skips carpetTilesLoaded when the cache has no carpet sprites', () => {
      const cache: AssetCache = {
        characters: { characters: [] },
        pets: null,
        floorTiles: null,
        wallTiles: null,
        carpetTiles: null,
        furniture: null,
        defaultLayout: null,
      };
      ctx = freshCtx(cache);

      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);

      const carpetMsgs = sent.filter((m) => m.type === 'carpetTilesLoaded');
      expect(carpetMsgs).toHaveLength(0);
    });

    it('always emits areaMappingsLoaded, even with no persisted mappings (sends {})', () => {
      handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx);

      const areaMsgs = sent.filter((m) => m.type === 'areaMappingsLoaded');
      expect(areaMsgs).toHaveLength(1);
      expect((areaMsgs[0] as { mappings: Record<string, string[]> }).mappings).toEqual({});
    });
  });
});

describe('clientMessageHandler: saveAgentSeats palette sync', () => {
  let tempHome: string;
  let originalHome: string | undefined;
  let store: AgentStateStore;
  let sent: Array<Record<string, unknown>>;
  let ctx: ClientMessageContext;

  // Tokened by default: these suites pin what a message DOES; the read-only
  // gate for untokened clients has its own suite below.
  function freshCtx(cache: AssetCache | null = null): ClientMessageContext {
    return { store, cache, privileged: true };
  }

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-cmh-seats-'));
    originalHome = process.env.HOME;
    process.env.HOME = tempHome;

    store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    sent = [];
    ctx = freshCtx();
  });

  afterEach(() => {
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
    store.dispose();
    removeTempDir(tempHome);
  });

  it('fills in the look of an agent that has none', () => {
    store.set(1, createTestAgent({ id: 1 }));

    handleClientMessage(
      { type: 'saveAgentSeats', seats: { '1': { palette: 4, repeat: 120, seatId: 'seat-a' } } },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(1)?.palette).toBe(4);
    expect(store.get(1)?.repeat).toBe(120);
  });

  it('never replaces a look the server already gave the agent', () => {
    // A browser that reconnects keeps the looks it had before and saves them
    // back; they must not overwrite what the server assigned meanwhile.
    store.set(2, createTestAgent({ id: 2, palette: 0, repeat: 0 }));

    handleClientMessage(
      { type: 'saveAgentSeats', seats: { '2': { palette: 2, repeat: 60, seatId: 'seat-b' } } },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(2)?.palette).toBe(0);
    expect(store.get(2)?.repeat).toBe(0);
  });

  it('drops an out-of-range palette', () => {
    store.set(1, createTestAgent({ id: 1 }));

    handleClientMessage(
      { type: 'saveAgentSeats', seats: { '1': { palette: 99, repeat: 50, seatId: null } } },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(1)?.palette).toBeUndefined();
    // repeat 50 is in range → still filled.
    expect(store.get(1)?.repeat).toBe(50);
  });

  it('drops a negative repeat', () => {
    store.set(1, createTestAgent({ id: 1 }));

    handleClientMessage(
      { type: 'saveAgentSeats', seats: { '1': { palette: 2, repeat: -5, seatId: null } } },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(1)?.palette).toBe(2);
    expect(store.get(1)?.repeat).toBeUndefined();
  });

  it('drops a non-integer palette', () => {
    store.set(1, createTestAgent({ id: 1 }));

    handleClientMessage(
      { type: 'saveAgentSeats', seats: { '1': { palette: 2.5, repeat: 90, seatId: null } } },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(1)?.palette).toBeUndefined();
    expect(store.get(1)?.repeat).toBe(90);
  });

  it('accepts the upper repeat boundary and lower palette boundary (0)', () => {
    store.set(1, createTestAgent({ id: 1 }));

    handleClientMessage(
      {
        type: 'saveAgentSeats',
        seats: { '1': { palette: 0, repeat: MAX_CHARACTER_REPEAT, seatId: null } },
      },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(1)?.palette).toBe(0);
    expect(store.get(1)?.repeat).toBe(MAX_CHARACTER_REPEAT);
  });

  it('silently skips seat entries for unknown agent ids', () => {
    handleClientMessage(
      {
        type: 'saveAgentSeats',
        seats: { '999': { palette: 3, repeat: 100, seatId: null } },
      },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(999)).toBeUndefined();
  });

  it('accepts palette 7 when 6 profiles and 2 external sprites make 8 palettes', () => {
    // The guard reads the palette count (character profiles + external
    // char_N.png sprites) instead of hardcoding 6. With 8, palette 7 is valid.
    setExternalCharacterCount(2);
    store.set(1, createTestAgent({ id: 1 }));

    handleClientMessage(
      {
        type: 'saveAgentSeats',
        seats: { '1': { palette: 7, repeat: 90, seatId: null } },
      },
      (m) => sent.push(m),
      ctx,
    );

    expect(store.get(1)?.palette).toBe(7);
    // palette 8 is still out of range for 8 palettes → dropped.
    handleClientMessage(
      {
        type: 'saveAgentSeats',
        seats: { '1': { palette: 8, repeat: 90, seatId: null } },
      },
      (m) => sent.push(m),
      ctx,
    );
    expect(store.get(1)?.palette).toBe(7);
    setExternalCharacterCount(0);
  });
});

describe('clientMessageHandler: character profiles', () => {
  let tempHome: string;
  let originalHome: string | undefined;
  let store: AgentStateStore;
  let sent: Array<Record<string, unknown>>;
  let broadcasts: Array<Record<string, unknown>>;

  const profilesFile = () => path.join(tempHome, '.pixel-agents', 'characters.json');
  const ctx = (): ClientMessageContext => ({ store, cache: null, privileged: true });

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-cmh-profiles-'));
    originalHome = process.env.HOME;
    process.env.HOME = tempHome;
    store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    sent = [];
    broadcasts = [];
    store.on('broadcast', (message) => broadcasts.push(message));
  });

  afterEach(() => {
    if (originalHome === undefined) delete process.env.HOME;
    else process.env.HOME = originalHome;
    store.dispose();
    removeTempDir(tempHome);
  });

  it('webviewReady sends the six default profiles when none are saved', () => {
    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx());
    const loaded = sent.find((m) => m.type === 'characterProfilesLoaded');
    expect(loaded?.profiles).toEqual(DEFAULT_CHARACTER_PROFILES);
    // profiles come before any character sprites
    const order = sent.map((m) => m.type);
    expect(order.indexOf('characterProfilesLoaded')).toBeLessThan(order.indexOf('layoutLoaded'));
  });

  it('saveCharacterProfiles persists, broadcasts with its saveId and moves the palette count', () => {
    const profiles = [
      { id: 'a', name: 'A', body: 'flat', v: 35 },
      { id: 'b', name: 'B', body: 'bust', hair: 'bob', v: 35 },
      { id: 'c', name: 'C', body: 'flat', v: 35 },
    ];
    handleClientMessage(
      { type: 'saveCharacterProfiles', profiles, saveId: 's1' },
      (m) => sent.push(m),
      ctx(),
    );

    expect(JSON.parse(fs.readFileSync(profilesFile(), 'utf-8'))).toEqual(profiles);
    expect(broadcasts).toContainEqual({
      type: 'characterProfilesLoaded',
      profiles,
      items: [],
      saveId: 's1',
    });
    // the answer is the broadcast; the sender gets no second, private copy
    expect(sent.filter((m) => m.type === 'characterProfilesLoaded')).toEqual([]);
    expect(getPaletteCount()).toBe(3);

    // the next client gets the saved list, with no saveId (it answers no save)
    sent = [];
    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), ctx());
    expect(sent.find((m) => m.type === 'characterProfilesLoaded')).toEqual({
      type: 'characterProfilesLoaded',
      profiles,
      items: [],
    });
  });

  it('a valid current-format save round-trips byte-identically into the broadcast', () => {
    /* eslint-disable pixel-agents/no-inline-colors -- pixel edits are hex data, not UI colours */
    const profiles = [
      ...DEFAULT_CHARACTER_PROFILES,
      {
        id: 'edited',
        name: 'Edited',
        body: 'bust',
        eyeShape: 'lidded',
        eyeRows: 'both',
        hair: 'bob',
        top: 'tshirt',
        colors: {
          skin: { h: 0, s: 0, b: 0, c: 0, palette: 'Tan' },
          hair: { h: 210.5, s: -12, b: 4, c: 0, colorize: true },
        },
        edits: {
          'top:tshirt': { cells: { '0': { '17': '#a1B2c3', '18': null } } },
          'body:bust': { cells: { '20': { '511': '#000000' } } },
        },
        futureField: { kept: [1, 2] },
        v: 35,
      },
    ];
    /* eslint-enable pixel-agents/no-inline-colors */
    const sentJson = JSON.stringify(profiles);
    handleClientMessage(
      { type: 'saveCharacterProfiles', profiles: JSON.parse(sentJson), saveId: 'rt' },
      (m) => sent.push(m),
      ctx(),
    );
    const echo = broadcasts.find((m) => m.type === 'characterProfilesLoaded');
    expect(echo?.saveId).toBe('rt');
    expect(JSON.stringify(echo?.profiles)).toBe(sentJson);
    expect(JSON.stringify(JSON.parse(fs.readFileSync(profilesFile(), 'utf-8')))).toBe(sentJson);
  });

  it("saves the wardrobe artifact's v30 profiles migrated (renamed bodies, eye shapes and parts)", () => {
    const profiles = [
      {
        body: 'light_female',
        eyeShape: 'light_male',
        hair: 'layer_21',
        edits: {
          'body:light_female': { rev: 1, cells: {} },
          'lashes:light_male': { rev: 1, cells: {} },
          'lashes:closed': { rev: 1, cells: {} },
          'hair:layer_21': { rev: 1, cells: {} },
        },
        v: 30,
      },
    ];
    const migrated = [
      {
        id: 'char-0',
        body: 'bust',
        eyeShape: 'plain',
        hair: 'mop',
        edits: {
          'body:bust': { cells: {} },
          'lashes:plain': { cells: {} },
          'lashes:closed': { cells: {} },
          'hair:mop': { cells: {} },
        },
        v: 35,
      },
    ];
    handleClientMessage(
      { type: 'saveCharacterProfiles', profiles, saveId: 'v30' },
      (m) => sent.push(m),
      ctx(),
    );
    expect(JSON.parse(fs.readFileSync(profilesFile(), 'utf-8'))).toEqual(migrated);
    // the broadcast is what was persisted, not what was sent
    expect(broadcasts).toContainEqual({
      type: 'characterProfilesLoaded',
      profiles: migrated,
      items: [],
      saveId: 'v30',
    });
  });

  it('answers a refused save to the sender alone, with the saved list and its saveId', () => {
    const saved = [{ id: 'kept', name: 'Kept', body: 'flat', v: 35 }];
    handleClientMessage(
      { type: 'saveCharacterProfiles', profiles: saved, saveId: 'ok' },
      (m) => sent.push(m),
      ctx(),
    );
    broadcasts = [];
    const refused = [
      [],
      [{ name: 'no body' }],
      'nope',
      [{ body: 'flat', colors: [] }],
      [{ body: 'flat', colors: { hair: 'red' } }],
      [{ body: 'flat', edits: { 'top:x': { rev: 1, cells: { '0': null } } } }],
    ];
    refused.forEach((profiles, i) => {
      handleClientMessage(
        { type: 'saveCharacterProfiles', profiles, saveId: `bad${i}` },
        (m) => sent.push(m),
        ctx(),
      );
    });
    expect(JSON.parse(fs.readFileSync(profilesFile(), 'utf-8'))).toEqual(saved);
    expect(broadcasts.filter((m) => m.type === 'characterProfilesLoaded')).toEqual([]);
    expect(sent.filter((m) => m.type === 'characterProfilesLoaded')).toEqual(
      refused.map((_, i) => ({
        type: 'characterProfilesLoaded',
        profiles: saved,
        items: [],
        saveId: `bad${i}`,
      })),
    );
  });

  it('answers a save whose write fails with the defaults still in effect', () => {
    // A directory where the file should be: the rename fails.
    fs.mkdirSync(profilesFile(), { recursive: true });
    handleClientMessage(
      { type: 'saveCharacterProfiles', profiles: [{ body: 'flat' }], saveId: 'w' },
      (m) => sent.push(m),
      ctx(),
    );
    expect(broadcasts.filter((m) => m.type === 'characterProfilesLoaded')).toEqual([]);
    expect(sent.find((m) => m.type === 'characterProfilesLoaded')).toEqual({
      type: 'characterProfilesLoaded',
      profiles: DEFAULT_CHARACTER_PROFILES,
      items: [],
      saveId: 'w',
    });
  });

  it('an untokened client cannot save profiles', () => {
    const profiles = [{ body: 'flat' }];
    handleClientMessage(
      { type: 'saveCharacterProfiles', profiles, saveId: 'x' },
      (m) => sent.push(m),
      { store, cache: null, privileged: false },
    );
    expect(fs.existsSync(profilesFile())).toBe(false);
    expect(broadcasts.filter((m) => m.type === 'characterProfilesLoaded')).toEqual([]);
    // refused like any other save: the sender is told the list still in effect
    expect(sent).toContainEqual({
      type: 'characterProfilesLoaded',
      profiles: DEFAULT_CHARACTER_PROFILES,
      items: [],
      saveId: 'x',
    });
  });
});

/**
 * Terminal control plane: how the handler wires PtySessionManager into the
 * protocol. The data plane (frames over /terminal/:agentId) is covered by
 * terminalRoutes.test.ts; the launch mechanics by standaloneAgentLauncher.
 * test.ts. What's asserted here is the dispatch glue: availability broadcast
 * on webviewReady, live-session re-announcement for reloading browsers, and
 * launch/close routing.
 */
describe('clientMessageHandler: standalone terminal control plane', () => {
  let tempHome: string;
  let originalHome: string | undefined;
  let store: AgentStateStore;
  let runtime: AgentRuntime;
  let sent: Array<Record<string, unknown>>;
  let broadcasts: Array<Record<string, unknown>>;

  class FakePty implements IPty {
    readonly pid = 4242;
    killSignals: Array<string | undefined> = [];
    onData(): void {}
    onExit(): void {}
    write(): void {}
    resize(): void {}
    kill(signal?: string): void {
      this.killSignals.push(signal);
    }
  }

  function workingPtyManager(): {
    manager: PtySessionManager;
    spawned: FakePty[];
    spawnArgs: string[][];
  } {
    const spawned: FakePty[] = [];
    const spawnArgs: string[][] = [];
    const module: PtyModule = {
      spawn: (_file, args) => {
        spawnArgs.push([...args]);
        const pty = new FakePty();
        spawned.push(pty);
        return pty;
      },
    };
    const manager = new PtySessionManager(() => ({ module, moduleId: 'fake-pty', reason: null }));
    return { manager, spawned, spawnArgs };
  }

  /** Minimal store agent; only identity fields matter to the control plane. */
  function makeAgent(id: number): AgentState {
    return {
      id,
      sessionId: `session-${id}`,
      terminalRef: undefined,
      isExternal: false,
      projectDir: path.join(tempHome, 'nowhere'),
      jsonlFile: path.join(tempHome, 'nowhere', `session-${id}.jsonl`),
      fileOffset: 0,
      lineBuffer: '',
      activeToolIds: new Set(),
      activeToolStatuses: new Map(),
      activeToolNames: new Map(),
      activeSubagentToolIds: new Map(),
      activeSubagentToolNames: new Map(),
      backgroundSpawns: new Map(),
      isWaiting: false,
      turnStatus: 'waiting for input',
      permissionSent: false,
      hadToolsInTurn: false,
      lastDataAt: 0,
      linesProcessed: 0,
      seenUnknownRecordTypes: new Set(),
      hookDelivered: false,
      contextTokens: 0,
      maxContextTokens: 200_000,
      providerId: 'claude',
    };
  }

  /** Tokened connection by default -- the terminal is a privileged surface, so
   *  every happy path below is what a client that opened the CLI's URL sees.
   *  The untokened cases pass `privileged: false` explicitly. */
  function ctx(overrides: Partial<ClientMessageContext> = {}): ClientMessageContext {
    return { store, cache: null, privileged: true, ...overrides };
  }

  function dispatch(msg: Record<string, unknown>, context: ClientMessageContext): void {
    handleClientMessage(msg, (m) => sent.push(m), context);
  }

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-cmh-term-test-'));
    originalHome = process.env.HOME;
    process.env.HOME = tempHome;

    store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    runtime = new AgentRuntime(store, claudeProvider);
    sent = [];
    broadcasts = [];
    store.on('broadcast', (message) => broadcasts.push(message));
  });

  afterEach(() => {
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
    runtime.dispose();
    store.dispose();
    removeTempDir(tempHome);
  });

  // ── webviewReady: availability ───────────────────────────────

  it('webviewReady announces terminal availability after capabilities, before existingAgents', () => {
    const { manager } = workingPtyManager();

    dispatch({ type: 'webviewReady' }, ctx({ ptyManager: manager }));

    const types = sent.map((m) => m.type);
    const availabilityIndex = types.indexOf('terminalAvailability');
    expect(sent[availabilityIndex]).toEqual({
      type: 'terminalAvailability',
      available: true,
      reason: undefined,
    });
    expect(availabilityIndex).toBeGreaterThan(types.indexOf('providerCapabilities'));
    expect(availabilityIndex).toBeLessThan(types.indexOf('existingAgents'));
  });

  it('webviewReady reports the unavailable reason (e.g. --no-terminal)', () => {
    const manager = PtySessionManager.disabled('Terminal disabled with --no-terminal.');

    dispatch({ type: 'webviewReady' }, ctx({ ptyManager: manager }));

    expect(sent).toContainEqual({
      type: 'terminalAvailability',
      available: false,
      reason: 'Terminal disabled with --no-terminal.',
    });
  });

  it('webviewReady tells an untokened client the terminal is unavailable, and why', () => {
    const { manager } = workingPtyManager();
    store.set(1, makeAgent(1));
    manager.create({ agentId: 1, command: 'claude', args: [], cwd: tempHome, env: {} });

    dispatch({ type: 'webviewReady' }, ctx({ ptyManager: manager, privileged: false }));

    expect(sent).toContainEqual({
      type: 'terminalAvailability',
      available: false,
      reason: TERMINAL_REQUIRES_TOKEN_REASON,
    });
    // No drawer tab to rebuild: the client could not attach to it anyway.
    expect(sent.map((m) => m.type)).not.toContain('terminalSessionOpened');
  });

  it('webviewReady omits every terminal message without a ptyManager (VS Code mode)', () => {
    store.set(1, makeAgent(1));

    dispatch({ type: 'webviewReady' }, ctx());

    const types = sent.map((m) => m.type);
    expect(types).not.toContain('terminalAvailability');
    expect(types).not.toContain('terminalSessionOpened');
  });

  // ── webviewReady: live-session re-announcement ───────────────

  it('webviewReady re-announces live terminals after existingAgents, and only those', () => {
    const { manager } = workingPtyManager();
    store.set(1, makeAgent(1));
    store.set(2, makeAgent(2));
    manager.create({ agentId: 1, command: 'claude', args: [], cwd: tempHome, env: {} });

    dispatch({ type: 'webviewReady' }, ctx({ ptyManager: manager }));

    const opened = sent.filter((m) => m.type === 'terminalSessionOpened');
    expect(opened).toEqual([{ type: 'terminalSessionOpened', agentId: 1 }]);
    const types = sent.map((m) => m.type);
    expect(types.indexOf('terminalSessionOpened')).toBeGreaterThan(types.indexOf('existingAgents'));
  });

  // ── launchAgent ──────────────────────────────────────────────

  it('launchAgent spawns a PTY-backed agent and announces its terminal', () => {
    const { manager } = workingPtyManager();

    dispatch({ type: 'launchAgent' }, ctx({ runtime, ptyManager: manager }));

    expect(store.size).toBe(1);
    const id = [...store][0][0];
    expect(manager.has(id)).toBe(true);
    expect(broadcasts).toContainEqual({ type: 'terminalSessionOpened', agentId: id });
  });

  it('launchAgent with a roster pick moves it to the front of the roster', () => {
    const { manager } = workingPtyManager();

    dispatch({ type: 'launchAgent', palette: 2 }, ctx({ runtime, ptyManager: manager }));

    expect(store.size).toBe(1);
    expect(readConfig().recentCharacters).toEqual([2]);
    expect(broadcasts).toContainEqual(expect.objectContaining({ type: 'recentCharactersLoaded' }));
  });

  it('launchAgent records no recency when the launch fails', () => {
    // No agent wears the pick, so it must not jump to the front of every
    // office's roster.
    const manager = PtySessionManager.disabled('Terminal disabled with --no-terminal.');

    dispatch({ type: 'launchAgent', palette: 2 }, ctx({ runtime, ptyManager: manager }));

    expect(store.size).toBe(0);
    expect(readConfig().recentCharacters ?? []).toEqual([]);
    expect(broadcasts.filter((m) => m.type === 'recentCharactersLoaded')).toEqual([]);
  });

  it('launchAgent is ignored from an untokened client', () => {
    const { manager } = workingPtyManager();

    dispatch({ type: 'launchAgent' }, ctx({ runtime, ptyManager: manager, privileged: false }));

    expect(store.size).toBe(0);
    expect(broadcasts).toHaveLength(0);
  });

  it('a worktree launch is refused from an untokened client, with no reply that could say why', () => {
    const { manager } = workingPtyManager();

    dispatch(
      { type: 'launchAgent', worktree: true },
      ctx({ runtime, ptyManager: manager, privileged: false }),
    );

    expect(store.size).toBe(0);
    expect(broadcasts).toHaveLength(0);
    expect(sent).toEqual([]);
  });

  it('launchAgent applies the persisted Permission mode, not a per-launch field', () => {
    const { manager, spawnArgs } = workingPtyManager();

    // Nothing stored: the default, auto — and a stale client field cannot
    // turn skip on — the launch message carries no permission field.
    dispatch(
      { type: 'launchAgent', bypassPermissions: true },
      ctx({ runtime, ptyManager: manager }),
    );
    expect(spawnArgs[0]).not.toContain('--dangerously-skip-permissions');
    expect(spawnArgs[0]?.[spawnArgs[0].indexOf('--permission-mode') + 1]).toBe('auto');

    // Mode skip: every launch gets the flag without the client saying so.
    dispatch({ type: 'setPermissionMode', mode: 'skip' }, ctx());
    dispatch({ type: 'launchAgent' }, ctx({ runtime, ptyManager: manager }));
    expect(spawnArgs[1]).toContain('--dangerously-skip-permissions');
  });

  it('setPermissionMode persists via the adapter and publishes the mode to every office', () => {
    dispatch({ type: 'setPermissionMode', mode: 'auto' }, ctx());
    expect(store.getAdapter()!.getSetting('pixel-agents.permissionMode', 'ask')).toBe('auto');
    expect(broadcasts).toContainEqual({ type: 'permissionModeUpdated', mode: 'auto' });

    broadcasts = [];
    dispatch({ type: 'setPermissionMode', mode: 'ask' }, ctx());
    expect(store.getAdapter()!.getSetting('pixel-agents.permissionMode', 'skip')).toBe('ask');
    expect(broadcasts).toContainEqual({ type: 'permissionModeUpdated', mode: 'ask' });
  });

  it('refuses setPermissionMode from an unprivileged client and tells it the truth', () => {
    // The escalation this pins: an untokened viewer (LAN, DNS-rebound page)
    // chooses skip, and the operator's NEXT launch from a tokened tab runs
    // with --dangerously-skip-permissions.
    const { manager, spawnArgs } = workingPtyManager();
    const runtime = new AgentRuntime(store, claudeProvider);

    dispatch({ type: 'setPermissionMode', mode: 'skip' }, ctx({ privileged: false }));

    expect(store.getAdapter()!.getSetting('pixel-agents.permissionMode', 'ask')).toBe('auto');
    // Nothing changed, so nothing is published to the other offices.
    expect(broadcasts.filter((m) => m.type === 'permissionModeUpdated')).toEqual([]);
    // The optimistic choice snaps back: the refused client gets the real value.
    expect(sent).toContainEqual(
      expect.objectContaining({ type: 'settingsLoaded', permissionMode: 'auto' }),
    );
    dispatch({ type: 'launchAgent' }, ctx({ runtime, ptyManager: manager }));
    expect(spawnArgs[0]).not.toContain('--dangerously-skip-permissions');
  });

  it('webviewReady reports the persisted Permission mode and the modes offered', () => {
    dispatch({ type: 'setPermissionMode', mode: 'skip' }, ctx());
    sent = [];

    dispatch({ type: 'webviewReady' }, ctx());

    const settings = sent.find((m) => m.type === 'settingsLoaded');
    expect(settings?.permissionMode).toBe('skip');
    expect(settings?.offeredPermissionModes).toEqual(['ask', 'auto', 'skip']);
  });

  // ── webviewReady: the host's own Directory ───────────────────

  it('webviewReady lists no host Directory while Show Start Directory is off (the default)', () => {
    const { manager } = workingPtyManager();

    dispatch({ type: 'webviewReady' }, ctx({ ptyManager: manager }));

    const directories = sent.find((m) => m.type === 'directoriesLoaded');
    expect(directories?.directories).toEqual([]);
    const settings = sent.find((m) => m.type === 'settingsLoaded');
    expect(settings?.showHostDirectories).toBe(false);
  });

  it('webviewReady contributes the server start directory as a host Directory when shown', () => {
    const { manager } = workingPtyManager();
    store.getAdapter()!.setSetting('pixel-agents.showHostDirectories', true);

    dispatch({ type: 'webviewReady' }, ctx({ ptyManager: manager }));

    const directories = sent.find((m) => m.type === 'directoriesLoaded');
    expect(directories?.directories).toEqual([
      { name: path.basename(process.cwd()), path: process.cwd(), source: 'host', isRepo: false },
    ]);
    const settings = sent.find((m) => m.type === 'settingsLoaded');
    expect(settings?.showHostDirectories).toBe(true);
  });

  it('setShowHostDirectories persists and rebroadcasts the list to every office', () => {
    const { manager } = workingPtyManager();
    const host = {
      name: path.basename(process.cwd()),
      path: process.cwd(),
      source: 'host',
      isRepo: false,
    };

    dispatch({ type: 'setShowHostDirectories', enabled: true }, ctx({ ptyManager: manager }));
    expect(store.getAdapter()!.getSetting('pixel-agents.showHostDirectories', false)).toBe(true);
    expect(broadcasts).toEqual([{ type: 'directoriesLoaded', directories: [host] }]);

    broadcasts = [];
    dispatch({ type: 'setShowHostDirectories', enabled: false }, ctx({ ptyManager: manager }));
    expect(store.getAdapter()!.getSetting('pixel-agents.showHostDirectories', true)).toBe(false);
    expect(broadcasts).toEqual([{ type: 'directoriesLoaded', directories: [] }]);
  });

  it('hiding the host Directories leaves user-defined ones listed', () => {
    const { manager } = workingPtyManager();
    const target = path.join(tempHome, 'side-project');
    fs.mkdirSync(target);
    dispatch(
      { type: 'saveDirectory', name: 'Side Project', path: target },
      ctx({ ptyManager: manager }),
    );
    broadcasts = [];

    dispatch({ type: 'setShowHostDirectories', enabled: false }, ctx({ ptyManager: manager }));

    expect(broadcasts).toEqual([
      {
        type: 'directoriesLoaded',
        directories: [{ name: 'Side Project', path: target, source: 'user', isRepo: false }],
      },
    ]);
  });

  it('refuses setShowHostDirectories from an unprivileged client and tells it the truth', () => {
    const { manager } = workingPtyManager();

    dispatch(
      { type: 'setShowHostDirectories', enabled: true },
      ctx({ ptyManager: manager, privileged: false }),
    );

    expect(store.getAdapter()!.getSetting('pixel-agents.showHostDirectories', false)).toBe(false);
    expect(broadcasts.filter((m) => m.type === 'directoriesLoaded')).toEqual([]);
    expect(sent).toContainEqual(
      expect.objectContaining({ type: 'settingsLoaded', showHostDirectories: false }),
    );
  });

  it('webviewReady contributes no Directory without a ptyManager (VS Code mode)', () => {
    dispatch({ type: 'webviewReady' }, ctx());

    expect(sent.map((m) => m.type)).not.toContain('directoriesLoaded');
  });

  // ── user-defined Directories ─────────────────────────────────

  it('saveDirectory persists and rebroadcasts the union to every office', () => {
    const { manager } = workingPtyManager();
    const target = path.join(tempHome, 'side-project');
    fs.mkdirSync(target);

    dispatch(
      { type: 'saveDirectory', name: 'Side Project', path: target },
      ctx({ ptyManager: manager }),
    );

    // Every office gets the list; only the saver gets the ack, carrying the
    // entry as stored (its name keys the saver's Area mapping).
    expect(sent).toEqual([
      {
        type: 'directorySaved',
        directory: { name: 'Side Project', path: target, source: 'user', isRepo: false },
      },
    ]);
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0].type).toBe('directoriesLoaded');
    expect(broadcasts[0].directories).toContainEqual({
      name: 'Side Project',
      path: target,
      source: 'user',
      isRepo: false,
    });
    expect(readConfig().directories).toEqual([{ name: 'Side Project', path: target }]);
  });

  it('ignores every Directory message from an unprivileged client', () => {
    // saveDirectory's validation is an exists-oracle for any path, suggestions
    // list project paths, and both mutations rewrite the machine-wide config.
    const { manager } = workingPtyManager();
    const target = path.join(tempHome, 'side-project');
    fs.mkdirSync(target);
    const untokened = ctx({ ptyManager: manager, privileged: false });

    dispatch({ type: 'saveDirectory', name: 'Side Project', path: target }, untokened);
    dispatch({ type: 'saveDirectory', name: 'Probe', path: path.join(tempHome, 'x') }, untokened);
    dispatch({ type: 'removeDirectory', path: target }, untokened);
    dispatch({ type: 'requestDirectorySuggestions' }, untokened);

    expect(sent).toEqual([]);
    expect(broadcasts).toEqual([]);
    expect(readConfig().directories).toEqual([]);
  });

  it('refuses external asset directory changes from an unprivileged client', () => {
    // An asset directory is read from outside ~/.pixel-agents/ and its sprites
    // are sent back over the socket -- an untokened viewer must not choose it.
    const reloads: number[] = [];
    const untokened = ctx({ privileged: false, onReloadAssets: async () => void reloads.push(1) });
    const outside = path.join(tempHome, 'someone-elses-pictures');

    dispatch({ type: 'addExternalAssetDirectory', path: outside }, untokened);
    dispatch({ type: 'removeExternalAssetDirectory', path: outside }, untokened);

    expect(readConfig().externalAssetDirectories).toEqual([]);
    expect(reloads).toEqual([]);
    // Each refusal answers with the real (unchanged) list.
    expect(sent).toEqual([
      { type: 'externalAssetDirectoriesUpdated', dirs: [] },
      { type: 'externalAssetDirectoriesUpdated', dirs: [] },
    ]);
  });

  it('applies external asset directory changes from a privileged client', () => {
    const reloads: number[] = [];
    const tokened = ctx({ onReloadAssets: async () => void reloads.push(1) });
    const assets = path.join(tempHome, 'my-assets');

    dispatch({ type: 'addExternalAssetDirectory', path: assets }, tokened);
    expect(readConfig().externalAssetDirectories).toEqual([assets]);
    dispatch({ type: 'removeExternalAssetDirectory', path: assets }, tokened);
    expect(readConfig().externalAssetDirectories).toEqual([]);
    expect(reloads).toHaveLength(2);
  });

  it('saveDirectory with an invalid path replies directoryRejected and persists nothing', () => {
    const { manager } = workingPtyManager();
    const missing = path.join(tempHome, 'not-there');

    dispatch(
      { type: 'saveDirectory', name: 'Broken', path: missing },
      ctx({ ptyManager: manager }),
    );

    expect(broadcasts).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe('directoryRejected');
    expect(sent[0].path).toBe(missing);
    expect(String(sent[0].reason)).toContain(missing);
    expect(readConfig().directories).toEqual([]);
  });

  it('removeDirectory drops the entry and rebroadcasts', () => {
    const { manager } = workingPtyManager();
    const target = path.join(tempHome, 'side-project');
    fs.mkdirSync(target);
    dispatch(
      { type: 'saveDirectory', name: 'Side Project', path: target },
      ctx({ ptyManager: manager }),
    );
    broadcasts = [];

    dispatch({ type: 'removeDirectory', path: target }, ctx({ ptyManager: manager }));

    expect(readConfig().directories).toEqual([]);
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0].directories).not.toContainEqual(
      expect.objectContaining({ path: target }) as unknown,
    );
  });

  it('launchAgent with a directoryPath labels the agent with its Directory name', () => {
    const { manager, spawned } = workingPtyManager();
    const target = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-launch-dir-')));
    try {
      dispatch(
        { type: 'saveDirectory', name: 'Side Project', path: target },
        ctx({ ptyManager: manager }),
      );

      dispatch(
        { type: 'launchAgent', directoryPath: target },
        ctx({ runtime, ptyManager: manager }),
      );

      expect(spawned).toHaveLength(1);
      const id = [...store][0][0];
      // Labelled with the Directory's NAME, not the launch path's basename:
      // that is what the user called it, and what its Area mapping is keyed by
      // (directoryAt in server/src/directories.ts).
      expect(store.get(id)?.directoryName).toBe('Side Project');
    } finally {
      removeTempDir(target);
    }
  });

  it('launchAgent falls back to the server cwd when no directoryPath is sent', () => {
    const { manager } = workingPtyManager();

    dispatch({ type: 'launchAgent' }, ctx({ runtime, ptyManager: manager }));

    const id = [...store][0][0];
    expect(store.get(id)?.directoryName).toBe(path.basename(process.cwd()));
  });

  it('launchAgent is ignored without a ptyManager', () => {
    dispatch({ type: 'launchAgent' }, ctx({ runtime }));

    expect(store.size).toBe(0);
    expect(broadcasts).toHaveLength(0);
  });

  // ── closeAgent ───────────────────────────────────────────────

  it('closeAgent kills the PTY and removes the agent', async () => {
    const { manager, spawned } = workingPtyManager();
    store.set(5, makeAgent(5));
    manager.create({ agentId: 5, command: 'claude', args: [], cwd: tempHome, env: {} });

    dispatch({ type: 'closeAgent', id: 5 }, ctx({ runtime, ptyManager: manager }));

    // Closed once it has checked for a Worktree to ask about (none here).
    await vi.waitFor(() => expect(spawned[0].killSignals.length).toBeGreaterThan(0));
    expect(manager.has(5)).toBe(false);
    expect(store.has(5)).toBe(false);
  });

  it('closeAgent from an untokened client leaves a PTY-backed agent running', () => {
    const { manager, spawned } = workingPtyManager();
    store.set(5, makeAgent(5));
    manager.create({ agentId: 5, command: 'claude', args: [], cwd: tempHome, env: {} });

    dispatch(
      { type: 'closeAgent', id: 5 },
      ctx({ runtime, ptyManager: manager, privileged: false }),
    );

    expect(spawned[0].killSignals).toHaveLength(0);
    expect(manager.has(5)).toBe(true);
    expect(store.has(5)).toBe(true);
  });

  it("closeAgent takes the Lead's teammates with it", async () => {
    const { manager } = workingPtyManager();
    store.set(5, { ...makeAgent(5), isTeamLead: true });
    store.set(6, { ...makeAgent(6), leadAgentId: 5, agentName: 'review-helper' });
    manager.create({ agentId: 5, command: 'claude', args: [], cwd: tempHome, env: {} });

    dispatch({ type: 'closeAgent', id: 5 }, ctx({ runtime, ptyManager: manager }));

    await vi.waitFor(() => expect(store.has(5)).toBe(false));
    expect(store.has(6)).toBe(false);
  });

  it('closeAgent removes an observed agent that has no PTY', async () => {
    store.set(7, makeAgent(7));

    dispatch(
      { type: 'closeAgent', id: 7 },
      ctx({ runtime, ptyManager: workingPtyManager().manager }),
    );

    await vi.waitFor(() => expect(store.has(7)).toBe(false));
  });
});

/**
 * Tokenless is read-only: an unprivileged client may load the office
 * (webviewReady) and nothing else. One gate at the top of handleClientMessage,
 * so this suite throws EVERY mutating message at it and checks that nothing on
 * disk or in the store moved.
 */
describe('clientMessageHandler: read-only (untokened) clients', () => {
  let tempHome: string;
  let originalHome: string | undefined;
  let store: AgentStateStore;
  let sent: Array<Record<string, unknown>>;

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-cmh-readonly-'));
    originalHome = process.env.HOME;
    process.env.HOME = tempHome;
    store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    sent = [];
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    removeTempDir(tempHome);
  });

  /** Everything under the temp HOME, as path -> contents. */
  function snapshotHome(): Record<string, string> {
    const out: Record<string, string> = {};
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else out[full] = fs.readFileSync(full, 'utf-8');
      }
    };
    walk(tempHome);
    return out;
  }

  it('refuses every mutating message and changes nothing', () => {
    const directory = path.join(tempHome, 'project');
    fs.mkdirSync(directory);
    const before = snapshotHome();
    const untokened: ClientMessageContext = {
      store,
      cache: null,
      privileged: false,
      onSetHooksEnabled: () => {
        throw new Error('side effect must not run');
      },
      onReloadAssets: () => {
        throw new Error('side effect must not run');
      },
    };

    for (const msg of [
      { type: 'launchAgent' },
      { type: 'closeAgent', id: 1 },
      { type: 'saveLayout', layout: { version: 1, cols: 1, rows: 1, tiles: [0], furniture: [] } },
      { type: 'saveAgentSeats', seats: { 1: { palette: 1 } } },
      { type: 'setSoundEnabled', enabled: false },
      { type: 'setLastSeenVersion', version: '9.9' },
      { type: 'setAgentLabel', agentLabel: { resting: { statuses: ['active'] } } },
      { type: 'setGhostHeadlessAgents', enabled: true },
      { type: 'setWatchAllSessions', enabled: true },
      { type: 'setHooksEnabled', providerId: 'claude', enabled: false },
      { type: 'hooksConsentResponse', providerId: 'claude', choice: 'allow' },
      { type: 'addExternalAssetDirectory', path: directory },
      { type: 'removeExternalAssetDirectory', path: directory },
      { type: 'saveAreaMappings', mappings: { Lab: ['project'] } },
      { type: 'setShowAreas', enabled: true },
      { type: 'setPermissionMode', mode: 'skip' },
      { type: 'saveCardOrder', order: [2, 1] },
      { type: 'saveDirectory', name: 'Project', path: directory },
      { type: 'removeDirectory', path: directory },
      { type: 'requestDirectorySuggestions' },
      { type: 'requestWorktrees', directoryPath: directory },
      {
        type: 'decideWorktree',
        directoryPath: directory,
        name: 'brave-otter',
        choice: 'discard',
        confirmedFiles: 1,
      },
      { type: 'requestDiagnostics' },
    ]) {
      handleClientMessage(msg, (m) => sent.push(m), untokened);
    }

    expect(snapshotHome()).toEqual(before);
    // Only truth-restoring replies come back -- no suggestions, no diagnostics.
    const replyTypes = new Set(sent.map((m) => m.type));
    expect([...replyTypes].sort()).toEqual([
      'areaMappingsLoaded',
      'cardOrderLoaded',
      'externalAssetDirectoriesUpdated',
      'settingsLoaded',
    ]);
  });

  it('answers a refused toggle with the real state so the control snaps back', () => {
    handleClientMessage({ type: 'setShowAreas', enabled: true }, (m) => sent.push(m), {
      store,
      cache: null,
      privileged: false,
    });
    expect(sent).toContainEqual(
      expect.objectContaining({ type: 'settingsLoaded', showAreas: false }),
    );

    sent = [];
    handleClientMessage(
      { type: 'saveAreaMappings', mappings: { Lab: ['x'] } },
      (m) => sent.push(m),
      { store, cache: null, privileged: false },
    );
    expect(sent).toEqual([{ type: 'areaMappingsLoaded', mappings: {} }]);
  });

  it('still loads the office', () => {
    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), {
      store,
      cache: null,
      privileged: false,
    });
    expect(sent.map((m) => m.type)).toEqual(
      expect.arrayContaining(['settingsLoaded', 'existingAgents', 'layoutLoaded']),
    );
  });

  it('tells the client FIRST whether it is read-only, so it never draws the controls', () => {
    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), {
      store,
      cache: null,
      privileged: false,
    });
    expect(sent[0]).toEqual({ type: 'officeAccess', readOnly: true });

    sent = [];
    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), {
      store,
      cache: null,
      privileged: true,
    });
    expect(sent[0]).toEqual({ type: 'officeAccess', readOnly: false });
  });
});

/**
 * The agent cards' order is the server's, so the desktop office and the phone
 * show the same cards in the same order.
 */
describe('clientMessageHandler: card order', () => {
  let tempHome: string;
  let originalHome: string | undefined;
  let store: AgentStateStore;
  let sent: Array<Record<string, unknown>>;
  let broadcasts: Array<Record<string, unknown>>;

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-cmh-cardorder-'));
    originalHome = process.env.HOME;
    process.env.HOME = tempHome;
    store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    store.on('broadcast', (m) => broadcasts.push(m as Record<string, unknown>));
    for (const id of [1, 2, 3]) store.set(id, createTestAgent({ id }));
    sent = [];
    broadcasts = [];
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    store.dispose();
    removeTempDir(tempHome);
  });

  const tokened = (): ClientMessageContext => ({ store, cache: null, privileged: true });

  it('saves a reorder and tells every open office', () => {
    handleClientMessage(
      { type: 'saveCardOrder', order: [3, 1, 2] },
      (m) => sent.push(m),
      tokened(),
    );

    expect(broadcasts).toEqual([{ type: 'cardOrderLoaded', order: [3, 1, 2] }]);
    expect(store.getAdapter()!.loadCardOrder!()).toEqual([3, 1, 2]);
  });

  it('keeps only agents that exist, each once', () => {
    handleClientMessage(
      { type: 'saveCardOrder', order: [3, 99, 3, -1, 1.5, 'x', 1] },
      (m) => sent.push(m),
      tokened(),
    );

    expect(store.getAdapter()!.loadCardOrder!()).toEqual([3, 1]);
  });

  it('ignores a payload that is not an order', () => {
    handleClientMessage({ type: 'saveCardOrder', order: 'nope' }, (m) => sent.push(m), tokened());

    expect(broadcasts).toEqual([]);
    expect(store.getAdapter()!.loadCardOrder!()).toEqual([]);
  });

  it('sends the order on connect, before the agents', () => {
    store.getAdapter()!.saveCardOrder!([2, 1]);

    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), tokened());

    const types = sent.map((m) => m.type);
    expect(sent).toContainEqual({ type: 'cardOrderLoaded', order: [2, 1] });
    expect(types.indexOf('cardOrderLoaded')).toBeLessThan(types.indexOf('existingAgents'));
  });

  it('answers a read-only reorder with the real order', () => {
    store.getAdapter()!.saveCardOrder!([2, 1]);

    handleClientMessage({ type: 'saveCardOrder', order: [1, 2] }, (m) => sent.push(m), {
      store,
      cache: null,
      privileged: false,
    });

    expect(sent).toEqual([{ type: 'cardOrderLoaded', order: [2, 1] }]);
    expect(broadcasts).toEqual([]);
    expect(store.getAdapter()!.loadCardOrder!()).toEqual([2, 1]);
  });
});

describe('clientMessageHandler: roster recency', () => {
  let tempHome: string;
  let originalHome: string | undefined;

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-cmh-recent-'));
    originalHome = process.env.HOME;
    process.env.HOME = tempHome;
  });

  afterEach(() => {
    process.env.HOME = originalHome;
    removeTempDir(tempHome);
  });

  it('sends the roster recency on connect', () => {
    const store = new AgentStateStore();
    store.setAdapter(new FileStateAdapter({ namespace: 'standalone' }));
    const sent: Array<Record<string, unknown>> = [];

    handleClientMessage({ type: 'webviewReady' }, (m) => sent.push(m), {
      store,
      cache: null,
      privileged: true,
    });

    expect(sent).toContainEqual({ type: 'recentCharactersLoaded', recent: [] });
    store.dispose();
  });
});
