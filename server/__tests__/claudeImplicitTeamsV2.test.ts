import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StateAdapter } from '../../core/src/adapter.js';
import { toPersistedAgent } from '../src/agentPersistence.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { scanAllTeammateFiles, scanTeamConfigsForRemovals } from '../src/fileWatcher.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { claudeTeamProvider } from '../src/providers/hook/claude/claudeTeamProvider.js';
import { processTranscriptLine } from '../src/transcriptParser.js';
import {
  appendRecords,
  seedImplicitTeam,
  spawnCall,
  spawnResult,
  SYNTHETIC_LEAD,
  SYNTHETIC_TEAM,
} from './fixtures/claudeImplicitTeam.js';

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    readFileSync: vi.fn(actual.readFileSync),
    readSync: vi.fn(actual.readSync),
    openSync: vi.fn(actual.openSync),
  };
});

describe('Claude 2.1.33x correlated implicit teams', () => {
  let root: string;
  let fixture: ReturnType<typeof seedImplicitTeam>;
  let store: AgentStateStore;
  let runtime: AgentRuntime;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-v2-'));
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
    fixture = seedImplicitTeam(root);
    store = new AgentStateStore();
    store.nextAgentId.current = 10;
    store.set(
      1,
      createAgentState({
        id: 1,
        sessionId: fixture.session,
        projectDir: fixture.project,
        jsonlFile: fixture.leadFile,
        isExternal: true,
      }),
    );
    runtime = new AgentRuntime(store, claudeProvider);
    runtime.registerAgent(fixture.session, 1);
  });
  afterEach(() => {
    runtime.stop();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });
  function scan() {
    scanAllTeammateFiles(
      store.nextAgentId,
      store,
      runtime.fileWatchers,
      runtime.pollingTimers,
      runtime.waitingTimers,
      runtime.permissionTimers,
      () => store.persist(),
    );
  }
  function writeConfig(value: unknown) {
    fs.writeFileSync(fixture.configPath, JSON.stringify(value));
  }
  const childNames = (store: AgentStateStore) =>
    [...store.values()]
      .filter((a) => a.leadAgentId !== undefined)
      .map((a) => a.agentName)
      .sort();

  it.each([undefined, 'true', true])(
    'shows exactly four characters with observed flag %s',
    (flag) => {
      fs.writeFileSync(fixture.leadFile, '');
      for (const s of fixture.sidecars)
        appendRecords(fixture.leadFile, spawnCall(s.toolId, s.meta.name, flag), s.result);
      scan();
      scan();
      expect(store.size).toBe(4);
      expect(childNames(store)).toEqual(['developer', 'qa', 'security']);
    },
  );
  it.each([
    { leadSessionId: 'another-session' },
    { leadAgentId: 'intruder@session-abcdef12' },
    { name: 'another-team' },
  ])('rejects inconsistent lead identity %j', (overrides) => {
    writeConfig({ ...fixture.config, ...overrides });
    scan();
    expect(store.size).toBe(1);
  });
  it.each([undefined, 'impostor@session-abcdef12', 'developer@another-team'])(
    'rejects an incorrect/missing member agentId %s',
    (id) => {
      writeConfig({
        ...fixture.config,
        members: fixture.config.members.map((m) => ({
          ...m,
          agentId: m.name === 'team-lead' ? m.agentId : id,
        })),
      });
      scan();
      expect(store.size).toBe(1);
    },
  );
  it('does not associate a second director with the same registry', () => {
    const other = seedImplicitTeam(
      root,
      '12345678-3456-4789-8abc-0123456789ab',
      SYNTHETIC_TEAM,
      'other',
    );
    writeConfig(fixture.config);
    store.set(
      2,
      createAgentState({
        id: 2,
        sessionId: other.session,
        projectDir: other.project,
        jsonlFile: other.leadFile,
        isExternal: true,
      }),
    );
    scan();
    expect([...store.values()].filter((a) => a.leadAgentId === 2)).toHaveLength(0);
    expect(store.size).toBe(5);
  });
  it('does not adopt old sidecars without corresponding Agent results', () => {
    fs.writeFileSync(fixture.leadFile, '');
    scan();
    expect(store.size).toBe(1);
  });
  it('does not treat an individual agent_id as sufficient evidence', () => {
    fs.writeFileSync(fixture.leadFile, '');
    appendRecords(fixture.leadFile, ...fixture.sidecars.map((s) => s.result));
    scan();
    expect(store.size).toBe(1);
  });
  it('rejects failed results even if they contain an agent_id', () => {
    fs.writeFileSync(fixture.leadFile, '');
    for (const s of fixture.sidecars)
      appendRecords(fixture.leadFile, s.call, spawnResult(s.toolId, s.taskId, true));
    scan();
    expect(store.size).toBe(1);
  });
  it.each([false, 'false', 1, null, 'unexpected'])(
    'does not promote foreground/unknown execution %s',
    (flag) => {
      fs.writeFileSync(fixture.leadFile, '');
      for (const s of fixture.sidecars)
        appendRecords(fixture.leadFile, spawnCall(s.toolId, s.meta.name, flag), s.result);
      scan();
      expect(store.size).toBe(1);
    },
  );
  it('switches generation using later correlated results, removes the old cast and preserves lead routing', () => {
    scan();
    expect(store.size).toBe(4);
    const oldIds = [...store.keys()].filter((id) => id !== 1);
    const next = seedImplicitTeam(root, SYNTHETIC_LEAD, 'session-fedcba98', 'second');
    scan();
    expect(store.size).toBe(4);
    expect(store.get(1)?.teamName).toBe(next.team);
    expect(oldIds.every((id) => !store.has(id))).toBe(true);
    runtime.handleHookEvent('claude', {
      hook_event_name: 'PreToolUse',
      session_id: SYNTHETIC_LEAD,
      tool_name: 'Read',
      tool_input: {},
    });
    expect(store.get(1)?.currentHookToolName).toBe('Read');
  });
  it('does not pick an arbitrary generation when two teams share the latest result batch', () => {
    const next = seedImplicitTeam(root, SYNTHETIC_LEAD, 'session-fedcba98', 'second');
    fs.writeFileSync(fixture.leadFile, '');
    appendRecords(fixture.leadFile, fixture.sidecars[0].call, next.sidecars[0].call, {
      type: 'user',
      message: {
        content: [
          fixture.sidecars[0].result.message.content[0],
          next.sidecars[0].result.message.content[0],
        ],
      },
    });
    scan();
    expect(store.size).toBe(1);
  });
  it('retains existing members while config is partially written', () => {
    scan();
    fs.writeFileSync(fixture.configPath, '{partial');
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
    scan();
    expect(store.size).toBe(4);
    writeConfig(fixture.config);
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
  });
  it('does not adopt when the director transcript is unavailable', () => {
    fs.unlinkSync(fixture.leadFile);
    scan();
    expect(store.size).toBe(1);
  });
  it('allows reactivation after authoritative config removal', () => {
    scan();
    const developer = [...store.values()].find((a) => a.agentName === 'developer')!;
    writeConfig({
      ...fixture.config,
      members: fixture.config.members.filter((m) => m.name !== 'developer'),
    });
    for (const id of scanTeamConfigsForRemovals(store)) runtime.removeTeammate(id, 'team-config');
    expect(store.has(developer.id)).toBe(false);
    writeConfig(fixture.config);
    scan();
    expect(store.size).toBe(4);
  });
  it('does not create a ghost Subtask on hook-driven SubagentStart for a named implicit spawn', () => {
    const messages: Array<Record<string, unknown>> = [];
    store.on('broadcast', (m) => messages.push(m));
    const s = fixture.sidecars[0];
    processTranscriptLine(
      1,
      JSON.stringify(s.call),
      store,
      runtime.waitingTimers,
      runtime.permissionTimers,
    );
    runtime.handleHookEvent('claude', {
      hook_event_name: 'PreToolUse',
      session_id: SYNTHETIC_LEAD,
      tool_name: 'Agent',
      tool_input: s.call.message.content[0].input,
    });
    runtime.handleHookEvent('claude', {
      hook_event_name: 'SubagentStart',
      session_id: SYNTHETIC_LEAD,
      agent_id: s.taskId,
      agent_type: 'general-purpose',
    });
    expect(messages.filter((m) => m.type === 'subagentToolStart')).toEqual([]);
    scan();
    expect(store.size).toBe(4);
  });
  it('does not reread whole transcripts or each config for every specialist on repeated scans', () => {
    vi.mocked(fs.readFileSync).mockClear();
    scan();
    const configReads = vi
      .mocked(fs.readFileSync)
      .mock.calls.filter(([p]) => p === fixture.configPath);
    expect(configReads.length).toBeLessThanOrEqual(1);
    vi.mocked(fs.readFileSync).mockClear();
    vi.mocked(fs.readSync).mockClear();
    scan();
    scan();
    expect(
      vi.mocked(fs.readFileSync).mock.calls.filter(([p]) => p === fixture.leadFile),
    ).toHaveLength(0);
    expect(vi.mocked(fs.readSync).mock.calls).toHaveLength(0);
  });
  it.each([
    [undefined, true],
    [true, true],
    [false, false],
    ['true', true],
    ['false', false],
    [1, false],
    [null, false],
    ['other', false],
  ])('normalizes named candidates (%s) independently of the tmux predicate', (flag, named) => {
    expect(
      claudeTeamProvider.namesTeammate!('Agent', { name: 'developer', run_in_background: flag }),
    ).toBe(named);
    expect(
      claudeTeamProvider.isTeammateSpawnCall('Agent', {
        name: 'developer',
        run_in_background: flag,
      }),
    ).toBe(flag === true);
  });

  it('recovers persisted membership and a later generation with a fresh provider/module index', async () => {
    scan();
    let saved = [...store.values()].map(toPersistedAgent).filter((p) => p !== null);
    runtime.stop();
    store = new AgentStateStore();
    const adapter: StateAdapter = {
      loadAgents: () => saved,
      saveAgents: (agents) => {
        saved = agents;
      },
      loadSeats: () => ({}),
      saveSeats: () => {},
      getSetting: <T>(_key: string, value: T): T => value,
      setSetting: () => {},
    };
    store.setAdapter(adapter);
    vi.resetModules();
    const reloaded = await import('../src/providers/hook/claude/claudeTeamProvider.js');
    const freshProvider = { ...claudeProvider, team: reloaded.claudeTeamProvider };
    runtime = new AgentRuntime(store, freshProvider);
    runtime.restoreExternalAgents();
    scan();
    expect(store.size).toBe(4);
    expect(saved).toHaveLength(4);
    const next = seedImplicitTeam(root, SYNTHETIC_LEAD, 'session-fedcba98', 'restored');
    scan();
    expect(store.size).toBe(4);
    expect(saved.filter((a) => a.teamName === next.team)).toHaveLength(4);
    runtime.handleHookEvent('claude', {
      hook_event_name: 'PreToolUse',
      session_id: SYNTHETIC_LEAD,
      tool_name: 'Read',
      tool_input: {},
    });
    expect(store.get(1)?.currentHookToolName).toBe('Read');
  });

  it('resuming the same registered team retains identities and seats', () => {
    scan();
    const ids = [...store.keys()];
    appendRecords(fixture.leadFile, {
      type: 'user',
      message: { content: 'Synthetic resumed turn' },
    });
    scan();
    expect([...store.keys()]).toEqual(ids);
    expect(store.get(1)?.teamName).toBe(fixture.team);
  });

  it.each(['truncate', 'replace', 'rewrite-larger'])(
    'invalidates transcript evidence on %s',
    (mode) => {
      scan();
      const next = seedImplicitTeam(root, SYNTHETIC_LEAD, 'session-fedcba98', 'newfile');
      const content =
        next.sidecars
          .flatMap((s) => [s.call, s.result])
          .map((r) => JSON.stringify(r))
          .join('\n') + '\n';
      if (mode === 'replace') {
        fs.writeFileSync(fixture.leadFile + '.replacement', content);
        fs.renameSync(fixture.leadFile + '.replacement', fixture.leadFile);
      } else {
        fs.writeFileSync(
          fixture.leadFile,
          content + (mode === 'rewrite-larger' ? '\n'.repeat(5000) : ''),
        );
      }
      scan();
      expect(store.get(1)?.teamName).toBe(next.team);
      expect(store.size).toBe(4);
    },
  );

  it('reads only bounded appends and retries a partial final record', () => {
    scan();
    const oldSize = fs.statSync(fixture.leadFile).size;
    const record = JSON.stringify({ type: 'user', message: { content: 'Synthetic append' } });
    fs.appendFileSync(fixture.leadFile, record.slice(0, -2));
    vi.mocked(fs.readSync).mockClear();
    scan();
    expect(store.size).toBe(4);
    expect(
      vi
        .mocked(fs.readSync)
        .mock.calls.every(
          (args) =>
            Number((args as unknown[])[4]) > 0 && Number((args as unknown[])[3]) <= 1024 * 1024,
        ),
    ).toBe(true);
    expect(oldSize).toBeGreaterThan(0);
    fs.appendFileSync(fixture.leadFile, record.slice(-2) + '\n');
    scan();
    expect(store.size).toBe(4);
  });

  it('defers discovery for large unfinished recovery without unbounded reads', () => {
    fs.writeFileSync(
      fixture.leadFile,
      (JSON.stringify({ type: 'user', message: { content: 'x'.repeat(900000) } }) + '\n').repeat(2),
    );
    for (const s of fixture.sidecars) appendRecords(fixture.leadFile, s.call, s.result);
    vi.mocked(fs.readSync).mockClear();
    scan();
    expect(store.size).toBe(1);
    expect(
      vi
        .mocked(fs.readSync)
        .mock.calls.every((args) => Number((args as unknown[])[3]) <= 1024 * 1024),
    ).toBe(true);
    scan();
    scan();
    scan();
    expect(store.size).toBe(4);
  });

  it('retains existing members and retries a temporarily unreadable registry', () => {
    scan();
    const original = vi.mocked(fs.readFileSync).getMockImplementation()!;
    try {
      vi.mocked(fs.readFileSync).mockImplementation(
        (...args: Parameters<typeof fs.readFileSync>) => {
          if (args[0] === fixture.configPath)
            throw Object.assign(new Error('synthetic read failure'), { code: 'EACCES' });
          return original(...args);
        },
      );
      scan();
      expect(scanTeamConfigsForRemovals(store)).toEqual([]);
      expect(store.size).toBe(4);
    } finally {
      vi.mocked(fs.readFileSync).mockImplementation(original);
    }
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
  });

  it('never promotes from stale cached evidence when a transcript read fails', () => {
    scan();
    const next = seedImplicitTeam(root, SYNTHETIC_LEAD, 'session-fedcba98', 'retry');
    const original = vi.mocked(fs.openSync).getMockImplementation()!;
    try {
      vi.mocked(fs.openSync).mockImplementation((...args: Parameters<typeof fs.openSync>) => {
        if (args[0] === fixture.leadFile)
          throw Object.assign(new Error('synthetic read failure'), { code: 'EACCES' });
        return original(...args);
      });
      scan();
      expect(store.get(1)?.teamName).toBe(fixture.team);
      expect(store.size).toBe(4);
    } finally {
      vi.mocked(fs.openSync).mockImplementation(original);
    }
    scan();
    expect(store.get(1)?.teamName).toBe(next.team);
    expect(store.size).toBe(4);
  });

  it('retains persistent members after task completion and despawns only on registry departure', () => {
    scan();
    runtime.handleHookEvent('claude', {
      hook_event_name: 'TaskCompleted',
      session_id: SYNTHETIC_LEAD,
      teammate_name: 'developer',
      task_subject: 'Synthetic completed task',
    });
    runtime.handleHookEvent('claude', {
      hook_event_name: 'SubagentStop',
      session_id: SYNTHETIC_LEAD,
      agent_id: fixture.sidecars[0].taskId,
      agent_transcript_path: fixture.sidecars[0].file,
    });
    expect(store.size).toBe(4);
    writeConfig({
      ...fixture.config,
      members: fixture.config.members.map((m) => ({ ...m, isActive: m.name !== 'developer' })),
    });
    for (const id of scanTeamConfigsForRemovals(store)) runtime.removeTeammate(id, 'team-config');
    expect(store.size).toBe(3);
    writeConfig(fixture.config);
    scan();
    expect(store.size).toBe(4);
  });

  it('still creates ordinary foreground hook-driven subagents', () => {
    const messages: Array<Record<string, unknown>> = [];
    store.on('broadcast', (m) => messages.push(m));
    const call = spawnCall('ordinary', 'helper', false);
    processTranscriptLine(
      1,
      JSON.stringify(call),
      store,
      runtime.waitingTimers,
      runtime.permissionTimers,
    );
    runtime.handleHookEvent('claude', {
      hook_event_name: 'PreToolUse',
      session_id: SYNTHETIC_LEAD,
      tool_name: 'Agent',
      tool_input: call.message.content[0].input,
    });
    runtime.handleHookEvent('claude', {
      hook_event_name: 'SubagentStart',
      session_id: SYNTHETIC_LEAD,
      agent_type: 'general-purpose',
    });
    expect(messages.filter((m) => m.type === 'subagentToolStart')).toHaveLength(1);
  });
  it('does not drop the cast for a transient missing registry during replacement', () => {
    scan();
    fs.unlinkSync(fixture.configPath);
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
    writeConfig(fixture.config);
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
    fs.unlinkSync(fixture.configPath);
    expect(scanTeamConfigsForRemovals(store)).toEqual([]);
    expect(scanTeamConfigsForRemovals(store)).toHaveLength(3);
  });

  it('does not infer tmux from a boolean flag after shared-session membership was proved', () => {
    scan();
    const call = spawnCall('additional', 'developer', true);
    processTranscriptLine(
      1,
      JSON.stringify(call),
      store,
      runtime.waitingTimers,
      runtime.permissionTimers,
    );
    expect(store.get(1)?.teamUsesTmux).not.toBe(true);
    expect(
      [...store.values()].filter((a) => a.leadAgentId === 1).every((a) => a.teamUsesTmux !== true),
    ).toBe(true);
  });
  it.each([
    { isActive: 'false' },
    { backendType: 'tmux' },
    { agentType: 'other' },
    { name: undefined },
  ])('rejects inconsistent registry member fields %j', (overrides) => {
    writeConfig({
      ...fixture.config,
      members: fixture.config.members.map((m) =>
        m.name === 'team-lead' ? m : { ...m, ...overrides },
      ),
    });
    scan();
    expect(store.size).toBe(1);
  });

  it.each([
    { name: 'impostor' },
    { teamName: 'session-other' },
    { spawnedAgentType: 'other' },
    { toolUseId: 'unrelated' },
  ])('rejects inconsistent sidecar identity %j', (overrides) => {
    for (const s of fixture.sidecars)
      fs.writeFileSync(s.metaPath, JSON.stringify({ ...s.meta, ...overrides }));
    scan();
    expect(store.size).toBe(1);
  });

  it('does not reassign the same role arbitrarily between two launches in one result batch', () => {
    const s = fixture.sidecars[0];
    const otherId = 'adeveloper-ambiguous';
    const otherFile = path.join(path.dirname(s.file), `agent-${otherId}.jsonl`);
    fs.writeFileSync(otherFile, '');
    fs.writeFileSync(otherFile.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(s.meta));
    fs.writeFileSync(fixture.leadFile, '');
    const otherResult = spawnResult('another-call', otherId);
    appendRecords(fixture.leadFile, s.call, spawnCall('another-call', 'developer'), {
      type: 'user',
      message: { content: [s.result.message.content[0], otherResult.message.content[0]] },
    });
    scan();
    expect(store.size).toBe(1);
  });
  it('does not index entire unrelated historical sessions during top-level legacy discovery', () => {
    const foreign = path.join(fixture.project, '99999999-3456-4789-8abc-0123456789ab.jsonl');
    fs.writeFileSync(
      foreign,
      JSON.stringify({ type: 'user', message: { content: 'Synthetic untagged session' } }) + '\n',
    );
    appendRecords(foreign, { type: 'assistant', message: { content: 'x'.repeat(300000) } });
    scan();
    vi.mocked(fs.readSync).mockClear();
    scan();
    scan();
    scan();
    expect(vi.mocked(fs.readSync).mock.calls).toHaveLength(0);
    expect(store.size).toBe(4);
  });

  it('isolates same-named specialists across two UUID directors and different teams', () => {
    const other = seedImplicitTeam(
      root,
      '12345678-3456-4789-8abc-0123456789ab',
      'session-12345678',
      'other',
    );
    store.set(
      2,
      createAgentState({
        id: 2,
        sessionId: other.session,
        projectDir: other.project,
        jsonlFile: other.leadFile,
        isExternal: true,
      }),
    );
    scan();
    expect(store.size).toBe(8);
    for (const leadId of [1, 2])
      expect([...store.values()].filter((a) => a.leadAgentId === leadId)).toHaveLength(3);
  });
  it('does not classify a non-spawn tool input.name as a pending teammate', () => {
    const messages: Array<Record<string, unknown>> = [];
    store.on('broadcast', (m) => messages.push(m));
    const call = spawnCall('ordinary', 'helper', false);
    processTranscriptLine(
      1,
      JSON.stringify(call),
      store,
      runtime.waitingTimers,
      runtime.permissionTimers,
    );
    runtime.handleHookEvent('claude', {
      hook_event_name: 'PreToolUse',
      session_id: SYNTHETIC_LEAD,
      tool_name: 'Read',
      tool_input: { name: 'synthetic-file' },
    });
    runtime.handleHookEvent('claude', {
      hook_event_name: 'SubagentStart',
      session_id: SYNTHETIC_LEAD,
      agent_type: 'general-purpose',
    });
    expect(messages.filter((m) => m.type === 'subagentToolStart')).toHaveLength(1);
  });
});
