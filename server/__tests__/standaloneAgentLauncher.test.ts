import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HookProvider } from '../../core/src/provider.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { JSONL_POLL_INTERVAL_MS, RESUME_FALLBACK_POLLS } from '../src/constants.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { resumedTranscript } from '../src/resumedTranscript.js';
import type { IPty, PtyModule, PtySpawnOptions } from '../src/terminal/ptyModule.js';
import { PtySessionManager } from '../src/terminal/ptySessionManager.js';
import { launchStandaloneAgent } from '../src/terminal/standaloneAgentLauncher.js';
import { sessionMarkersUnset } from '../src/terminal/terminalEnv.js';
import { removeTempDir } from './helpers/removeTempDir.js';

/**
 * launchStandaloneAgent is the standalone counterpart of the VS Code adapter's
 * launchNewTerminal: it must register a store agent, spawn the provider's
 * launch command in a PTY, and clean everything up when that process exits.
 * These tests drive it with a REAL AgentRuntime + AgentStateStore (the launcher
 * mutates runtime maps directly, so faking them would just restate the
 * implementation) and a fake PTY module (spawning real processes would be slow
 * and platform-dependent -- see ptySessionManager.test.ts).
 */

class FakePty implements IPty {
  readonly pid = 4242;
  killSignals: Array<string | undefined> = [];
  private exitListener: ((e: { exitCode: number; signal?: number }) => void) | null = null;

  onData(): void {}
  onExit(listener: (e: { exitCode: number; signal?: number }) => void): void {
    this.exitListener = listener;
  }
  write(): void {}
  resize(): void {}
  kill(signal?: string): void {
    this.killSignals.push(signal);
  }

  /** Test driver: simulate the process exiting on its own. */
  exit(exitCode = 0): void {
    this.exitListener?.({ exitCode });
  }
}

interface PtyHarness {
  manager: PtySessionManager;
  spawned: FakePty[];
  spawnArgs: Array<{ file: string; args: string[] | string; options: PtySpawnOptions }>;
}

function workingPtyManager(): PtyHarness {
  const spawned: FakePty[] = [];
  const spawnArgs: PtyHarness['spawnArgs'] = [];
  const module: PtyModule = {
    spawn: (file, args, options) => {
      spawnArgs.push({ file, args, options });
      const pty = new FakePty();
      spawned.push(pty);
      return pty;
    },
  };
  const manager = new PtySessionManager(() => ({ module, moduleId: 'fake-pty', reason: null }));
  return { manager, spawned, spawnArgs };
}

describe('launchStandaloneAgent', () => {
  let tempDir: string;
  let projectDir: string;
  let store: AgentStateStore;
  let runtime: AgentRuntime;
  let broadcasts: Array<Record<string, unknown>>;

  /** Real Claude provider with only the session-dir lookup redirected into the
   *  test's temp dir, so buildLaunchCommand stays the production one and the
   *  test asserts the actual launched command shape. */
  function provider(overrides: Partial<HookProvider> = {}): HookProvider {
    return { ...claudeProvider, getSessionDirs: () => [projectDir], ...overrides };
  }

  function launch(harness: PtyHarness, options = {}): number | null {
    return launchStandaloneAgent(
      { store, runtime, ptyManager: harness.manager, provider: provider() },
      options,
    );
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-launcher-test-'));
    projectDir = path.join(tempDir, 'project-sessions');
    fs.mkdirSync(projectDir, { recursive: true });
    store = new AgentStateStore();
    runtime = new AgentRuntime(store, claudeProvider);
    broadcasts = [];
    store.on('broadcast', (message) => broadcasts.push(message));
  });

  afterEach(() => {
    vi.useRealTimers();
    runtime.dispose();
    store.dispose();
    removeTempDir(tempDir);
  });

  it('starts Codex with an isolated rollout marker and no Claude flags or poller', () => {
    const harness = workingPtyManager();
    const id = launch(harness, { cwd: tempDir, codex: true, asks: { bypassPermissions: true } })!;
    const agent = store.get(id)!;
    expect(agent.providerId).toBe('codex');
    const { file, args, options } = harness.spawnArgs[0];
    expect(file).toBe('codex');
    expect(args).toEqual([]);
    expect(options.env?.CODEX_INTERNAL_ORIGINATOR_OVERRIDE).toBe('pixel-agents-' + agent.sessionId);
    expect(runtime.jsonlPollTimers.has(id)).toBe(false);
    harness.spawned[0].exit(0);
    expect(store.has(id)).toBe(false);
  });

  // ── Successful launch ────────────────────────────────────────

  it('resumes a past session: same id, --resume, its transcript read from the end, its old seat asked for', () => {
    const harness = workingPtyManager();
    const sessionId = '0b8a701c-400d-41ea-801f-40de5e070a8d';
    const transcript = path.join(projectDir, `${sessionId}.jsonl`);
    fs.writeFileSync(transcript, '{"type":"user"}\n{"type":"assistant"}\n');

    const id = launch(harness, {
      cwd: tempDir,
      palette: 3,
      resume: { sessionId, transcript, seatId: 'chair-7' },
    });

    const agent = store.get(id!);
    expect(agent?.sessionId).toBe(sessionId);
    expect(agent?.jsonlFile).toBe(transcript);
    expect(agent?.fileOffset).toBe(fs.statSync(transcript).size);
    expect(agent?.seatId).toBe('chair-7');
    expect(agent?.palette).toBe(3);
    expect(harness.spawnArgs[0].args).toEqual(['--resume', sessionId]);
    // It knows where its session runs: its first hook is no move.
    expect(agent?.cwd).toBe(tempDir);
  });

  it('a fresh launch reports an empty context (a full gauge) at once; a resume does not', () => {
    const harness = workingPtyManager();
    const id = launch(harness, { cwd: tempDir });
    expect(broadcasts).toContainEqual(
      expect.objectContaining({ type: 'agentContextUsage', id, contextTokens: 0 }),
    );
    expect(store.get(id!)?.contextReported).toBe(true);

    broadcasts.length = 0;
    const sessionId = '0b8a701c-400d-41ea-801f-40de5e070a8d';
    const transcript = path.join(projectDir, `${sessionId}.jsonl`);
    fs.writeFileSync(transcript, '{"type":"user"}\n');
    launch(harness, { cwd: tempDir, resume: { sessionId, transcript } });
    expect(broadcasts.some((m) => m.type === 'agentContextUsage')).toBe(false);
  });

  it('spawns the provider launch command in a PTY and registers the agent', () => {
    const harness = workingPtyManager();
    const cwd = path.join(tempDir, 'workspace');
    fs.mkdirSync(cwd);

    const id = launch(harness, { cwd });

    expect(id).toBe(1);
    const agent = store.get(1);
    expect(agent).toBeDefined();
    expect(agent?.isExternal).toBe(false);
    expect(agent?.projectDir).toBe(projectDir);
    expect(agent?.providerId).toBe(claudeProvider.id);
    expect(agent?.jsonlFile).toBe(path.join(projectDir, `${agent?.sessionId}.jsonl`));
    // Palette is assigned server-side like every other creation path, so the
    // agentCreated broadcast carries it and a reload restores the same look
    // without the webview having to persist a client-side pick.
    expect(agent?.palette).toBeTypeOf('number');
    expect(agent?.repeat).toBeTypeOf('number');

    // The real claude launch command, spawned in the requested cwd.

    expect(harness.spawnArgs).toHaveLength(1);
    expect(harness.spawnArgs[0].file).toBe('claude');
    expect(harness.spawnArgs[0].args).toEqual(['--session-id', agent?.sessionId]);
    expect(harness.spawnArgs[0].options.cwd).toBe(cwd);
    expect(harness.manager.has(1)).toBe(true);

    // Pre-registered so the project scanner won't mistake the new JSONL for /clear.
    expect(runtime.knownJsonlFiles.has(agent!.jsonlFile)).toBe(true);
    expect(runtime.activeAgentId.current).toBe(1);

    // The UI learns a terminal exists so the drawer opens a tab.
    expect(broadcasts).toContainEqual({ type: 'terminalSessionOpened', agentId: 1 });
  });

  it("never hands a launched agent the office's own CLI session markers", () => {
    // A server started from inside a Claude Code session inherits that
    // session's markers; passed on, the agent's CLI believes it is a child
    // session and saves no transcript (which the office reads).
    const markers = {
      CLAUDECODE: '1',
      CLAUDE_PID: '123',
      CLAUDE_EFFORT: 'high',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CODE_EXECPATH: '/x/claude',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CODE_SESSION_ID: 'abc',
      CLAUDE_CODE_SESSION_ATTENDED: '1',
      CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/s',
      CLAUDE_CODE_MESSAGING_TOKEN: 't',
    };
    const kept = {
      ANTHROPIC_MODEL: 'opus',
      CLAUDE_CODE_USE_BEDROCK: '1',
      PIXEL_TEST_KEPT: 'yes',
    };
    for (const [key, value] of Object.entries({ ...markers, ...kept })) vi.stubEnv(key, value);
    try {
      const harness = workingPtyManager();
      launch(harness);
      const env = harness.spawnArgs[0].options.env as Record<string, string>;
      for (const key of Object.keys(markers)) expect(env[key], key).toBeUndefined();
      for (const [key, value] of Object.entries(kept)) expect(env[key], key).toBe(value);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('VS Code unsets the same markers in the terminals it creates', () => {
    expect(
      sessionMarkersUnset(claudeProvider, {
        CLAUDECODE: '1',
        CLAUDE_CODE_SESSION_ID: 'abc',
        ANTHROPIC_API_KEY: 'k',
        PATH: '/bin',
      }),
    ).toEqual({ CLAUDECODE: null, CLAUDE_CODE_SESSION_ID: null });
  });

  it('takes its Directory from the launch request, not from the folder it runs in', () => {
    const harness = workingPtyManager();
    const directoryPath = path.join(tempDir, 'side-project');
    const elsewhere = path.join(tempDir, 'somewhere-else');
    fs.mkdirSync(directoryPath);
    fs.mkdirSync(elsewhere);

    const id = launch(harness, {
      directory: { name: 'Side Project', path: directoryPath, source: 'user', characters: [4] },
      cwd: elsewhere,
    });

    // Named after the Directory (the Area-mapping key), wearing its default
    // character, while the process runs in the other folder.
    expect(store.get(id!)?.directoryName).toBe('Side Project');
    expect(store.get(id!)?.palette).toBe(4);
    expect(harness.spawnArgs[0].options.cwd).toBe(elsewhere);
  });

  it('runs in its Directory when no folder is given; with no Directory it is named after its folder', () => {
    const harness = workingPtyManager();
    const directoryPath = path.join(tempDir, 'side-project');
    fs.mkdirSync(directoryPath);

    launch(harness, { directory: { name: 'Side Project', path: directoryPath, source: 'user' } });
    expect(harness.spawnArgs[0].options.cwd).toBe(directoryPath);

    const id = launch(harness, { cwd: directoryPath });
    expect(store.get(id!)?.directoryName).toBe('side-project');
  });

  it('wears the character picked from the roster even when it is taken, the copy in red clothes', () => {
    const harness = workingPtyManager();

    launch(harness, { palette: 2 });
    launch(harness, { palette: 2 });

    expect(store.get(1)).toMatchObject({ palette: 2, repeat: 0 });
    expect(store.get(2)).toMatchObject({ palette: 2, repeat: 1 });
  });

  it('ignores a picked character that is not in the roster', () => {
    const harness = workingPtyManager();

    launch(harness, { palette: 999 });

    const palette = store.get(1)?.palette;
    expect(palette).toBeTypeOf('number');
    expect(palette).not.toBe(999);
  });

  it('passes bypassPermissions through to the launch command', () => {
    const harness = workingPtyManager();

    launch(harness, { asks: { bypassPermissions: true } });

    expect(harness.spawnArgs[0].args).toContain('--dangerously-skip-permissions');
  });

  // ── Refusal paths (each must leave the store and id counter untouched) ──

  it('returns null without burning an agent id when the terminal is unavailable', () => {
    const manager = PtySessionManager.disabled('no terminal in this test');

    const id = launchStandaloneAgent({ store, runtime, ptyManager: manager, provider: provider() });

    expect(id).toBeNull();
    expect(store.size).toBe(0);
    expect(store.nextAgentId.current).toBe(1);
    expect(broadcasts).toHaveLength(0);
  });

  it('returns null when the provider cannot build a launch command', () => {
    const harness = workingPtyManager();

    const id = launchStandaloneAgent(
      {
        store,
        runtime,
        ptyManager: harness.manager,
        provider: provider({ buildLaunchCommand: undefined }),
      },
      {},
    );

    expect(id).toBeNull();
    expect(store.size).toBe(0);
    expect(harness.spawnArgs).toHaveLength(0);
  });

  it('returns null when the provider returns no session dirs', () => {
    const harness = workingPtyManager();

    const id = launchStandaloneAgent(
      {
        store,
        runtime,
        ptyManager: harness.manager,
        provider: provider({ getSessionDirs: () => [] }),
      },
      {},
    );

    expect(id).toBeNull();
    expect(store.size).toBe(0);
    expect(harness.spawnArgs).toHaveLength(0);
  });

  it('rolls back the agent id when the PTY spawn throws', () => {
    const module: PtyModule = {
      spawn: () => {
        throw new Error('posix_spawnp failed');
      },
    };
    const manager = new PtySessionManager(() => ({ module, moduleId: 'fake-pty', reason: null }));

    const id = launchStandaloneAgent({ store, runtime, ptyManager: manager, provider: provider() });

    expect(id).toBeNull();
    expect(store.size).toBe(0);
    expect(store.nextAgentId.current).toBe(1);
  });

  // ── Process exit cleanup ─────────────────────────────────────

  it('removes the agent and announces the close when the process exits', () => {
    const harness = workingPtyManager();
    const id = launch(harness)!;

    harness.spawned[0].exit(3);

    expect(broadcasts).toContainEqual({ type: 'terminalSessionClosed', agentId: id, exitCode: 3 });
    expect(store.has(id)).toBe(false);
    expect(harness.manager.has(id)).toBe(false);
  });

  it("removes the Lead's teammates when its process exits", () => {
    const harness = workingPtyManager();
    const id = launch(harness)!;
    const lead = store.get(id)!;
    store.set(id + 1, { ...lead, id: id + 1, leadAgentId: id, agentName: 'review-helper' });

    harness.spawned[0].exit(0);

    expect(store.has(id)).toBe(false);
    expect(store.has(id + 1)).toBe(false);
  });

  // ── JSONL adoption poll ──────────────────────────────────────

  it('starts watching the session JSONL once it appears', () => {
    vi.useFakeTimers();
    const harness = workingPtyManager();
    const id = launch(harness)!;
    const agent = store.get(id)!;

    // File not there yet: the poll stays armed.
    vi.advanceTimersByTime(JSONL_POLL_INTERVAL_MS);
    expect(runtime.jsonlPollTimers.has(id)).toBe(true);

    fs.writeFileSync(agent.jsonlFile, '');
    vi.advanceTimersByTime(JSONL_POLL_INTERVAL_MS);

    expect(runtime.jsonlPollTimers.has(id)).toBe(false);
    expect(runtime.pollingTimers.has(id)).toBe(true);
  });

  it('does not adopt the JSONL of an agent that was closed while polling', () => {
    vi.useFakeTimers();
    const harness = workingPtyManager();
    const id = launch(harness)!;
    const agent = store.get(id)!;

    runtime.removeAgent(id);
    fs.writeFileSync(agent.jsonlFile, '');
    vi.advanceTimersByTime(JSONL_POLL_INTERVAL_MS);

    expect(runtime.jsonlPollTimers.has(id)).toBe(false);
    expect(runtime.pollingTimers.has(id)).toBe(false);
  });

  it('a /resume typed in the terminal: past the threshold, the agent moves to the newest new transcript', () => {
    vi.useFakeTimers();
    const harness = workingPtyManager();
    const id = launch(harness)!;
    const expected = store.get(id)!.jsonlFile;
    const stamp = (file: string, secondsFromNow: number) => {
      const t = Date.now() / 1000 + secondsFromNow;
      fs.utimesSync(file, t, t);
    };
    // Older than the launch: never a candidate.
    const old = path.join(projectDir, 'old-session.jsonl');
    fs.writeFileSync(old, '');
    stamp(old, -60);

    // Before the threshold a new transcript is left alone.
    const resumed = path.join(projectDir, 'resumed-session.jsonl');
    fs.writeFileSync(resumed, '');
    stamp(resumed, 5);
    vi.advanceTimersByTime(JSONL_POLL_INTERVAL_MS * RESUME_FALLBACK_POLLS);
    expect(store.get(id)!.jsonlFile).toBe(expected);
    expect(runtime.jsonlPollTimers.has(id)).toBe(true);

    vi.advanceTimersByTime(JSONL_POLL_INTERVAL_MS);
    expect(store.get(id)!.jsonlFile).toBe(resumed);
    expect(runtime.jsonlPollTimers.has(id)).toBe(false);
  });

  it('resumedTranscript skips a transcript another agent reads', () => {
    const harness = workingPtyManager();
    const id = launch(harness)!;
    const taken = path.join(projectDir, 'taken.jsonl');
    fs.writeFileSync(taken, '');
    store.get(id)!.jsonlFile = taken;
    expect(resumedTranscript(store, projectDir, 0, '*.jsonl')).toBeNull();
  });

  it("resumedTranscript takes files only: a session's folder beside the transcripts is never one", () => {
    // The CLI keeps a `<sessionId>/` folder (sub-agents, tool results) beside
    // transcripts; one whose name ends like a transcript is still a folder.
    const folder = path.join(projectDir, 'folder.jsonl');
    fs.mkdirSync(folder);
    expect(resumedTranscript(store, projectDir, 0, '*.jsonl')).toBeNull();

    const transcript = path.join(projectDir, 'resumed.jsonl');
    fs.writeFileSync(transcript, '');
    expect(resumedTranscript(store, projectDir, 0, '*.jsonl')).toBe(transcript);
  });

  it('resumedTranscript finds nothing for a provider that declares no transcript pattern', () => {
    fs.writeFileSync(path.join(projectDir, 'resumed.jsonl'), '');
    fs.writeFileSync(path.join(projectDir, 'notes.txt'), '');
    expect(resumedTranscript(store, projectDir, 0, undefined)).toBeNull();
  });
});
