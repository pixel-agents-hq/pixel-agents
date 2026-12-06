import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StateAdapter } from '../../core/src/adapter.js';
import { toPersistedAgent } from '../src/agentPersistence.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import {
  scanAllTeammateFiles,
  scanTeamConfigsForRemovals,
  setTeammateRegisterCallback,
  setTeamProvider,
} from '../src/fileWatcher.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { claudeTeamProvider } from '../src/providers/hook/claude/claudeTeamProvider.js';
import { SessionRouter } from '../src/sessionRouter.js';
import { processTranscriptLine, setHookProvider } from '../src/transcriptParser.js';

describe('Claude implicit in-process teams without transcript tags or legacy spawn results', () => {
  let root: string;
  let project: string;
  let configPath: string;
  let store: AgentStateStore;
  let runtime: AgentRuntime | undefined;
  const watchers = new Map<number, fs.FSWatcher>();
  const polling = new Map<number, ReturnType<typeof setInterval>>();
  const waiting = new Map<number, ReturnType<typeof setTimeout>>();
  const permission = new Map<number, ReturnType<typeof setTimeout>>();
  const nextId = { current: 10 };
  const roles = ['developer', 'security', 'qa'];
  const router = new SessionRouter();

  function config(overrides: Record<string, unknown> = {}, destination = configPath) {
    fs.writeFileSync(
      destination,
      JSON.stringify({
        name: 'synthetic-team',
        leadSessionId: 'lead',
        leadAgentId: 'team-lead@synthetic-team',
        members: ['team-lead', ...roles].map((name) => ({
          name,
          agentId: `${name}@synthetic-team`,
          agentType: 'general-purpose',
          backendType: 'in-process',
        })),
        ...overrides,
      }),
    );
  }

  function sidecar(role: string, overrides: Record<string, unknown> = {}, session = 'lead') {
    const dir = path.join(project, session, 'subagents');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `agent-${role}.jsonl`);
    fs.writeFileSync(file, JSON.stringify({ type: 'assistant', message: { content: [] } }) + '\n');
    fs.writeFileSync(
      file.replace('.jsonl', '.meta.json'),
      JSON.stringify({
        name: role,
        agentType: 'general-purpose',
        teamName: 'synthetic-team',
        taskKind: 'in_process_teammate',
        spawnDepth: 0,
        spawnedAgentType: 'general-purpose',
        ...overrides,
      }),
    );
    if ('teamName' in overrides && overrides.teamName === undefined) return file;
    // Correlation now requires the individual launch result, as observed in 2.1.33x.
    const leadFile = path.join(project, `${session}.jsonl`);
    for (const record of [
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: `spawn-${role}`, name: 'Agent', input: { name: role } },
          ],
        },
      },
      {
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: `spawn-${role}`, content: `agent_id: ${role}` },
          ],
        },
      },
    ])
      fs.appendFileSync(leadFile, JSON.stringify(record) + '\n');
    return file;
  }

  function scan() {
    scanAllTeammateFiles(nextId, store, watchers, polling, waiting, permission, () =>
      store.persist(),
    );
  }

  beforeEach(() => {
    runtime = undefined;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-implicit-'));
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    project = path.join(root, 'project');
    fs.mkdirSync(project);
    configPath = path.join(root, '.claude', 'teams', 'synthetic-team', 'config.json');
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    config();
    store = new AgentStateStore();
    const file = path.join(project, 'lead.jsonl');
    fs.writeFileSync(
      file,
      JSON.stringify({ type: 'user', message: { content: 'Synthetic task' } }) + '\n',
    );
    store.set(
      1,
      createAgentState({
        id: 1,
        sessionId: 'lead',
        projectDir: project,
        jsonlFile: file,
        isExternal: false,
      }),
    );
    setTeamProvider(claudeTeamProvider);
    setHookProvider(claudeProvider);
    setTeammateRegisterCallback((session, id) => router.register(session, id));
    router.register('lead', 1);
  });

  afterEach(() => {
    runtime?.stop();
    for (const watcher of watchers.values()) watcher.close();
    for (const timer of polling.values()) clearInterval(timer);
    for (const timer of waiting.values()) clearTimeout(timer);
    for (const timer of permission.values()) clearTimeout(timer);
    watchers.clear();
    polling.clear();
    waiting.clear();
    permission.clear();
    setTeammateRegisterCallback(() => {});
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it.each([undefined, 'true'])(
    'adopts all three specialists without toolUseId (background=%s), without duplicates or replacing the lead route',
    (background) => {
      for (const role of roles) {
        sidecar(role);
        processTranscriptLine(
          1,
          JSON.stringify({
            type: 'assistant',
            message: {
              content: [
                {
                  type: 'tool_use',
                  id: `spawn-${role}`,
                  name: 'Agent',
                  input: {
                    name: role,
                    description: `Synthetic ${role}`,
                    prompt: 'Synthetic work',
                    subagent_type: 'general-purpose',
                    ...(background ? { run_in_background: background } : {}),
                  },
                },
              ],
            },
          }),
          store,
          waiting,
          permission,
        );
      }
      scan();
      scan();
      expect(
        [...store.values()]
          .map((a) => a.agentName)
          .filter(Boolean)
          .sort(),
      ).toEqual([...roles].sort());
      expect(store.size).toBe(4);
      expect(store.get(1)?.isTeamLead).toBe(true);
      expect(router.resolve('lead')).toBe(1);
      for (const member of [...store.values()].filter((a) => a.id !== 1)) {
        expect(member.leadAgentId).toBe(1);
        expect(member.teamName).toBe('synthetic-team');
        expect(member.sessionId).toBe('lead');
      }
      expect(scanTeamConfigsForRemovals(store)).toEqual([]);
      config({
        members: [
          {
            name: 'team-lead',
            agentId: 'team-lead@synthetic-team',
            agentType: 'general-purpose',
            backendType: 'in-process',
          },
        ],
      });
      expect(scanTeamConfigsForRemovals(store).sort()).toEqual(
        [...store.keys()].filter((id) => id !== 1).sort(),
      );
    },
  );

  it('keeps registry membership when a sidecar also matches a live background task id', () => {
    for (const role of roles) {
      sidecar(role);
      store.get(1)!.backgroundSpawns.set(`spawn-${role}`, { taskId: role });
    }
    scan();
    expect(store.size).toBe(4);
    for (const child of [...store.values()].filter((a) => a.leadAgentId === 1)) {
      expect(child.teamName).toBe('synthetic-team');
    }
    config({
      members: [
        {
          name: 'team-lead',
          agentId: 'team-lead@synthetic-team',
          agentType: 'general-purpose',
          backendType: 'in-process',
        },
      ],
    });
    expect(scanTeamConfigsForRemovals(store)).toHaveLength(3);
  });

  it('does not collapse specialists sharing agentType when the lead already has a team', () => {
    store.get(1)!.teamName = 'synthetic-team';
    roles.forEach((role) => sidecar(role));
    scan();
    scan();
    expect(store.size).toBe(4);
    expect(
      [...store.values()]
        .map((a) => a.agentName)
        .filter(Boolean)
        .sort(),
    ).toEqual([...roles].sort());
  });

  it('waits for a readable registry instead of adopting unverified sidecars', () => {
    sidecar('developer');
    fs.writeFileSync(configPath, '{partial');
    scan();
    expect(store.size).toBe(1);
    config();
    scan();
    expect(store.size).toBe(2);
  });

  it('resolves the lead from sidecars and config even after an earlier untagged read', () => {
    expect(
      claudeTeamProvider.getTeamMetadataForSession(path.join(project, 'lead.jsonl')),
    ).toBeNull();
    sidecar('developer');
    expect(claudeTeamProvider.getTeamMetadataForSession(path.join(project, 'lead.jsonl'))).toEqual({
      teamName: 'synthetic-team',
    });
  });

  it.each([
    { name: 'different-team' },
    { leadAgentId: undefined },
    { members: [{ name: 'team-lead' }] },
    { members: null },
  ])('does not infer membership from names with inconsistent config %j', (overrides) => {
    sidecar('developer');
    config(overrides);
    scan();
    expect(store.size).toBe(1);
    expect(store.get(1)?.teamName).toBeUndefined();
  });

  it('isolates identical names in different teams and lead directories', () => {
    const otherConfig = path.join(root, '.claude', 'teams', 'other-team', 'config.json');
    fs.mkdirSync(path.dirname(otherConfig), { recursive: true });
    config(
      {
        name: 'other-team',
        leadSessionId: 'other',
        leadAgentId: 'team-lead@other-team',
        members: ['team-lead', ...roles].map((name) => ({
          name,
          agentId: `${name}@other-team`,
          agentType: 'general-purpose',
          backendType: 'in-process',
        })),
      },
      otherConfig,
    );
    sidecar('developer', { teamName: 'other-team' }, 'other');
    const file = path.join(project, 'other.jsonl');
    if (!fs.existsSync(file)) fs.writeFileSync(file, '');
    store.set(
      2,
      createAgentState({
        id: 2,
        sessionId: 'other',
        projectDir: project,
        jsonlFile: file,
        isExternal: false,
      }),
    );
    sidecar('developer');
    scan();
    const first = [...store.values()].filter((a) => a.leadAgentId === 1);
    const second = [...store.values()].filter((a) => a.leadAgentId === 2);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(first[0].teamName).toBe('synthetic-team');
    expect(second[0].teamName).toBe('other-team');
  });

  it('rejects opaque config leadSessionId without matching director evidence', () => {
    config({ leadSessionId: 'harness-id-with-no-transcript' });
    roles.forEach((role) => sidecar(role));
    scan();
    expect(store.size).toBe(1);
  });

  it.each([{ teamName: undefined }, { name: undefined }, { teamName: '../synthetic-team' }])(
    'ignores incomplete or unsafe sidecar %j',
    (meta) => {
      sidecar('developer', meta);
      scan();
      expect(store.size).toBe(1);
    },
  );

  it('does not seat an explicitly foreground Agent even with a registered sidecar and no toolUseId', () => {
    sidecar('developer');
    const record = JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            id: 'foreground',
            name: 'Agent',
            input: { name: 'developer', run_in_background: false },
          },
        ],
      },
    });
    fs.writeFileSync(path.join(project, 'lead.jsonl'), record + '\n');
    processTranscriptLine(1, record, store, waiting, permission);
    scan();
    expect(store.size).toBe(1);
  });

  it('does not readopt finished members when another specialist is still active', () => {
    roles.forEach((role) => sidecar(role));
    scan();
    const removed = [...store.values()].find((a) => a.agentName === 'developer')!;
    store.delete(removed.id);
    config({
      members: ['team-lead', ...roles].map((name) => ({
        name,
        agentId: `${name}@synthetic-team`,
        agentType: 'general-purpose',
        backendType: 'in-process',
        isActive: name !== 'developer',
      })),
    });
    scan();
    expect([...store.values()].filter((a) => a.agentName === 'developer')).toHaveLength(0);
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
    fs.unlinkSync(configPath);
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
    expect(scanTeamConfigsForRemovals(store)).toHaveLength(2);
  });

  it('keeps ordinary uncorrelated subagents out of an implicit team', () => {
    sidecar('developer');
    sidecar('ordinary', { teamName: undefined, name: undefined });
    scan();
    expect([...store.values()].map((a) => a.agentName).filter(Boolean)).toEqual(['developer']);
  });

  function runtimeScan() {
    scanAllTeammateFiles(
      nextId,
      store,
      runtime!.fileWatchers,
      runtime!.pollingTimers,
      runtime!.waitingTimers,
      runtime!.permissionTimers,
      () => store.persist(),
    );
  }

  function assertLeadReceivesHooks() {
    runtime!.handleHookEvent('claude', {
      hook_event_name: 'PreToolUse',
      session_id: 'lead',
      tool_name: 'Read',
      tool_input: { file_path: '/synthetic.ts' },
    });
    expect(store.get(1)?.currentHookToolName).toBe('Read');
  }

  it.each(['single', 'all'])('cleans up %s teammates and preserves the lead hook route', (mode) => {
    runtime = new AgentRuntime(store, claudeProvider);
    runtime.registerAgent('lead', 1);
    roles.forEach((role) => sidecar(role));
    runtimeScan();
    const children = [...store.values()].filter((a) => a.leadAgentId === 1);
    const unregister = vi.spyOn(runtime, 'unregisterAgent');
    if (mode === 'all') runtime.removeTeammates(1);
    else for (const child of children) runtime.removeTeammate(child.id, 'team-config');
    expect(store.size).toBe(1);
    for (const child of children) expect(runtime.pollingTimers.has(child.id)).toBe(false);
    expect(unregister).not.toHaveBeenCalledWith('lead');
    assertLeadReceivesHooks();
  });

  it.each([false, true])(
    'restores persisted teammates without replacing the lead route (reverse=%s)',
    (reverse) => {
      store.get(1)!.isExternal = true;
      roles.forEach((role) => sidecar(role));
      scan();
      const persisted = [...store.values()].map(toPersistedAgent).filter((p) => p !== null);
      if (reverse) persisted.reverse();
      store = new AgentStateStore();
      const adapter: StateAdapter = {
        loadAgents: () => persisted,
        saveAgents: () => {},
        loadSeats: () => ({}),
        saveSeats: () => {},
        loadCardOrder: () => [],
        saveCardOrder: () => {},
        getSetting: <T>(_key: string, defaultValue: T): T => defaultValue,
        setSetting: () => {},
      };
      store.setAdapter(adapter);
      runtime = new AgentRuntime(store, claudeProvider);
      runtime.restoreExternalAgents();
      expect(store.size).toBe(4);
      assertLeadReceivesHooks();
      runtimeScan();
      expect(store.size).toBe(4);
    },
  );

  it('does not promote ordinary teamless subagents', () => {
    sidecar('developer', { teamName: undefined, name: undefined, toolUseId: 'ordinary' });
    scan();
    expect(store.size).toBe(1);
  });
});
