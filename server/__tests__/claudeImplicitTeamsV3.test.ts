import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TeamProvider } from '../../core/src/teamProvider.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import {
  scanAllTeammateFiles,
  scanTeamConfigsForRemovals,
  setTeamProvider,
} from '../src/fileWatcher.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { ClaudeTeamDiagnostics } from '../src/providers/hook/claude/claudeTeamDiagnostics.js';
import { ClaudeTeamEvidence } from '../src/providers/hook/claude/claudeTeamEvidence.js';
import { createClaudeTeamProvider } from '../src/providers/hook/claude/claudeTeamProvider.js';
import {
  TEAM_DIAGNOSTIC_LIMIT,
  TEAM_EVIDENCE_LINE_BYTES,
  TEAM_EVIDENCE_READ_BYTES,
  TEAM_EVIDENCE_SCAN_BYTES,
} from '../src/providers/hook/claude/constants.js';
import {
  appendRecords,
  seedImplicitTeam,
  spawnCall,
  spawnResult,
} from './fixtures/claudeImplicitTeam.js';

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return { ...actual, fstatSync: vi.fn(actual.fstatSync), readSync: vi.fn(actual.readSync) };
});

describe('V3 explicit CEO conditions', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-v3-'));
    vi.stubEnv('HOME', root);
    vi.stubEnv('USERPROFILE', root);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('rejects one tool_use_id authorizing two different individual task ids', () => {
    const fixture = seedImplicitTeam(root);
    const first = fixture.sidecars[0];
    appendRecords(fixture.leadFile, spawnResult(first.toolId, 'adeveloper-another-individual'));
    const reader = new ClaudeTeamEvidence();
    expect(reader.read(fixture.leadFile).status).toBe('invalid');
  });

  it('D3: a modern registry cannot remove another director’s same-named member', () => {
    const fixture = seedImplicitTeam(root);
    const registry = {
      ...fixture.config,
      members: fixture.config.members.filter((member) => member.name !== 'qa'),
    };
    fs.writeFileSync(fixture.configPath, JSON.stringify(registry));
    const store = new AgentStateStore();
    const init = { projectDir: fixture.project, jsonlFile: fixture.leadFile, isExternal: true };
    store.set(1, createAgentState({ ...init, id: 1, sessionId: fixture.session }));
    store.set(
      2,
      createAgentState({ ...init, id: 2, sessionId: '12345678-3456-4789-8abc-0123456789ab' }),
    );
    for (const [id, leadAgentId] of [
      [3, 1],
      [4, 2],
    ]) {
      store.set(
        id,
        createAgentState({
          ...init,
          id,
          sessionId: store.get(leadAgentId)!.sessionId,
          leadAgentId,
          agentName: 'qa',
          teamName: fixture.team,
        }),
      );
    }
    setTeamProvider(createClaudeTeamProvider());
    expect(scanTeamConfigsForRemovals(store)).toEqual([3]);
  });
  function scan(provider: TeamProvider, fixture: ReturnType<typeof seedImplicitTeam>) {
    provider.beginScan?.();
    try {
      const metadata = provider.getTeamMetadataForSession(fixture.leadFile);
      return {
        metadata,
        entries: provider.discoverTeammates(fixture.project, fixture.session, metadata?.teamName),
      };
    } finally {
      provider.endScan?.();
    }
  }

  it.each([undefined, 'true'])(
    'D1/D2: admits the exact observed sidecar and list result, flag=%s',
    (flag) => {
      const fixture = seedImplicitTeam(root, undefined, undefined, undefined, flag);
      expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(3);
    },
  );

  it.each([
    [{ agentType: 'general-purpose' }, 3],
    [{ agentType: 'unusual-label' }, 3],
    [{ agentType: undefined }, 3],
    [{ agentType: '' }, 3],
    [{ spawnedAgentType: undefined }, 0],
    [{ spawnedAgentType: 'other' }, 0],
    [{ taskKind: 'agent' }, 0],
    [{ spawnDepth: 1 }, 0],
  ] as const)('D1: sidecar override %j yields %s members', (overrides, count) => {
    const fixture = seedImplicitTeam(root);
    for (const sidecar of fixture.sidecars)
      fs.writeFileSync(sidecar.metaPath, JSON.stringify({ ...sidecar.meta, ...overrides }));
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(count);
  });

  it('D1/D10: an unexpected label warns once across three specialists and five scans', () => {
    const fixture = seedImplicitTeam(root);
    for (const sidecar of fixture.sidecars)
      fs.writeFileSync(
        sidecar.metaPath,
        JSON.stringify({ ...sidecar.meta, agentType: 'unexpected-label' }),
      );
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const provider = createClaudeTeamProvider();
    for (let i = 0; i < 5; i++) expect(scan(provider, fixture).entries).toHaveLength(3);
    expect(warnings).toHaveBeenCalledTimes(1);
  });

  it('D4: a later proven ordinary helper does not block the valid team', () => {
    const fixture = seedImplicitTeam(root);
    const taskId = 'ahelper-synthetic';
    const file = path.join(path.dirname(fixture.sidecars[0].file), `agent-${taskId}.jsonl`);
    fs.writeFileSync(file, '');
    fs.writeFileSync(
      file.replace(/\.jsonl$/, '.meta.json'),
      JSON.stringify({ name: 'helper', agentType: 'general-purpose' }),
    );
    appendRecords(fixture.leadFile, spawnCall('helper', 'helper'), spawnResult('helper', taskId));
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(3);
  });

  it('D4: after a cold restore, a departed latest role does not block its two peers', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(
      fixture.configPath,
      JSON.stringify({
        ...fixture.config,
        members: fixture.config.members.filter((m) => m.name !== 'qa'),
      }),
    );
    expect(
      scan(createClaudeTeamProvider(), fixture)
        .entries.map((e) => e.teammateName)
        .sort(),
    ).toEqual(['developer', 'security']);
  });

  it('D4: unresolved newer evidence for a role never readopts that role’s older transcript', () => {
    const fixture = seedImplicitTeam(root);
    const newer = spawnCall('new-developer', 'developer');
    // Missing developer sidecar precedes a later, valid security result.
    fs.writeFileSync(fixture.leadFile, '');
    const dev = fixture.sidecars[0];
    const security = fixture.sidecars[1];
    appendRecords(
      fixture.leadFile,
      dev.call,
      dev.result,
      newer,
      spawnResult('new-developer', 'adeveloper-pending'),
      security.call,
      security.result,
    );
    const entries = scan(createClaudeTeamProvider(), fixture).entries;
    expect(entries.filter((e) => e.teammateName === 'developer')).toHaveLength(0);
  });

  it('D8: tags-only does not destroy or stop a full index', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(
      fixture.leadFile,
      JSON.stringify({ type: 'user', teamName: fixture.team }) + '\n',
    );
    for (const sidecar of fixture.sidecars)
      appendRecords(fixture.leadFile, sidecar.call, sidecar.result);
    const reader = new ClaudeTeamEvidence();
    reader.read(fixture.leadFile, true);
    expect(reader.read(fixture.leadFile).status).toBe('ready');
    reader.read(fixture.leadFile, true);
    const full = reader.read(fixture.leadFile);
    expect(full.status === 'ready' ? full.launches.length : -1).toBe(3);
  });

  it('D9: a corrupt line before independent complete launches can recover', () => {
    const fixture = seedImplicitTeam(root);
    const records = fs.readFileSync(fixture.leadFile, 'utf8');
    fs.writeFileSync(fixture.leadFile, 'synthetic-corrupt-line\n' + records);
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(3);
  });

  it('D9: a gap between a call and its result cannot authorize membership', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(fixture.leadFile, '');
    for (const sidecar of fixture.sidecars) {
      appendRecords(fixture.leadFile, sidecar.call);
      fs.appendFileSync(fixture.leadFile, 'corrupt\n');
      appendRecords(fixture.leadFile, sidecar.result);
    }
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(0);
  });

  it('D10: a successful named Agent without an id warns without logging content', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(fixture.leadFile, '');
    const marker = 'SYNTHETIC_SECRET_MUST_NOT_BE_LOGGED';
    const call = spawnCall('no-id', 'developer');
    call.message.content[0].input.prompt = marker + '-prompt';
    appendRecords(
      fixture.leadFile,
      call,
      { type: 'assistant', message: { content: [{ type: 'text', text: marker + '-response' }] } },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'no-id',
              content: [{ type: 'text', text: marker }],
            },
          ],
        },
      },
    );
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const provider = createClaudeTeamProvider();
    for (let i = 0; i < 5; i++) scan(provider, fixture);
    expect(warnings).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warnings.mock.calls)).not.toContain(marker);
  });
  it.each([false, true])(
    'D3: historical registry removal supports independent/tmux members (tmux=%s)',
    (tmux) => {
      const fixture = seedImplicitTeam(root);
      fs.writeFileSync(
        fixture.configPath,
        JSON.stringify({
          name: fixture.team,
          leadSessionId: 'historical-opaque',
          members: [{ name: 'team-lead' }, { name: 'qa', isActive: false }],
        }),
      );
      const store = new AgentStateStore();
      const init = { projectDir: fixture.project, jsonlFile: fixture.leadFile, isExternal: true };
      store.set(1, createAgentState({ ...init, id: 1, sessionId: fixture.session }));
      store.set(
        2,
        createAgentState({
          ...init,
          id: 2,
          sessionId: 'independent-session',
          leadAgentId: 1,
          agentName: 'qa',
          teamName: fixture.team,
          teamUsesTmux: tmux,
        }),
      );
      setTeamProvider(createClaudeTeamProvider());
      expect(scanTeamConfigsForRemovals(store)).toEqual([2]);
    },
  );

  it('D3/D10: a contradictory modern registry is retained and warns only once', () => {
    const fixture = seedImplicitTeam(root);
    const provider = createClaudeTeamProvider();
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 5; i++)
      expect(provider.readTeamMembership!(fixture.team, 'foreign-session').status).toBe('invalid');
    expect(warnings).toHaveBeenCalledTimes(1);
  });

  it('D5: 20 MiB recovery reaches trailing launches within 22 bounded scans', () => {
    const fixture = seedImplicitTeam(root);
    const launches = fs.readFileSync(fixture.leadFile, 'utf8');
    const filler =
      JSON.stringify({ type: 'user', message: { content: 'x'.repeat(500000) } }) + '\n';
    fs.writeFileSync(fixture.leadFile, filler.repeat(42) + launches);
    const reader = new ClaudeTeamEvidence();
    let read: ReturnType<typeof reader.read> = { status: 'pending' };
    for (let i = 0; i < 22 && read.status === 'pending'; i++) read = reader.read(fixture.leadFile);
    expect(read.status === 'ready' ? read.launches.length : -1).toBe(3);
  });

  it('D5: all directors share a global recovery budget per discovery pass', () => {
    const fixtures = Array.from({ length: 10 }, (_, i) => {
      const head = i.toString(16).padStart(8, '0');
      const fixture = seedImplicitTeam(
        root,
        `${head}-3456-4789-8abc-0123456789ab`,
        `session-${head}`,
      );
      const original = fs.readFileSync(fixture.leadFile, 'utf8');
      fs.writeFileSync(fixture.leadFile, '\n'.repeat(2 * TEAM_EVIDENCE_READ_BYTES) + original);
      return fixture;
    });
    const provider = createClaudeTeamProvider();
    vi.mocked(fs.readSync).mockClear();
    provider.beginScan!();
    try {
      fixtures.forEach((f) => provider.getTeamMetadataForSession(f.leadFile));
    } finally {
      provider.endScan!();
    }
    const bytes = vi
      .mocked(fs.readSync)
      .mock.calls.reduce((sum, args) => sum + Number((args as unknown[])[3]), 0);
    expect(bytes).toBeLessThanOrEqual(TEAM_EVIDENCE_SCAN_BYTES);
  });

  it('D6: verified concurrent append keeps recovery offsets rather than restarting', () => {
    const fixture = seedImplicitTeam(root);
    const originalText = fs.readFileSync(fixture.leadFile, 'utf8');
    fs.writeFileSync(fixture.leadFile, '\n'.repeat(3 * TEAM_EVIDENCE_READ_BYTES) + originalText);
    const original = vi.mocked(fs.fstatSync).getMockImplementation()!;
    let stats = 0;
    try {
      vi.mocked(fs.fstatSync).mockImplementation((...args: Parameters<typeof fs.fstatSync>) => {
        if (++stats % 2 === 0 && stats <= 6) fs.appendFileSync(fixture.leadFile, '\n');
        return original(...args);
      });
      const reader = new ClaudeTeamEvidence();
      vi.mocked(fs.readSync).mockClear();
      for (let i = 0; i < 5; i++) reader.read(fixture.leadFile);
      const positions = vi
        .mocked(fs.readSync)
        .mock.calls.filter((args) => Number((args as unknown[])[3]) > 64)
        .map((args) => Number((args as unknown[])[4]));
      expect(positions).toContain(TEAM_EVIDENCE_READ_BYTES);
      expect(reader.read(fixture.leadFile).status).toBe('ready');
    } finally {
      vi.mocked(fs.fstatSync).mockImplementation(original);
    }
  });

  it('D7: a 2 MiB line is skipped with bounded partial storage and later launches recover', () => {
    const fixture = seedImplicitTeam(root);
    const original = fs.readFileSync(fixture.leadFile, 'utf8');
    fs.writeFileSync(
      fixture.leadFile,
      JSON.stringify({
        type: 'user',
        message: { content: 'x'.repeat(2 * TEAM_EVIDENCE_LINE_BYTES) },
      }) +
        '\n' +
        original,
    );
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reader = new ClaudeTeamEvidence();
    let read: ReturnType<typeof reader.read> = { status: 'pending' };
    for (let i = 0; i < 5 && read.status === 'pending'; i++) {
      read = reader.read(fixture.leadFile);
      const states = (reader as unknown as { files: Map<string, { partialBytes: number }> }).files;
      expect([...states.values()].every((s) => s.partialBytes <= TEAM_EVIDENCE_LINE_BYTES)).toBe(
        true,
      );
    }
    expect(read.status === 'ready' ? read.launches.length : -1).toBe(3);
    expect(warnings).toHaveBeenCalledTimes(1);
  });

  it('D7: multibyte UTF-8 remains valid across tiny append chunks', () => {
    const fixture = seedImplicitTeam(root);
    const original = fs.readFileSync(fixture.leadFile, 'utf8');
    fs.writeFileSync(
      fixture.leadFile,
      JSON.stringify({ type: 'user', message: { content: '😀'.repeat(13) } }) + '\n' + original,
    );
    const reader = new ClaudeTeamEvidence();
    let read: ReturnType<typeof reader.read> = { status: 'pending' };
    for (let i = 0; i < 2000 && read.status === 'pending'; i++) {
      read = reader.read(fixture.leadFile, false, { remaining: 17 });
      const states = (reader as unknown as { files: Map<string, { partial: unknown[] }> }).files;
      expect([...states.values()].every((state) => state.partial.length <= 16)).toBe(true);
    }
    expect(read.status === 'ready' ? read.launches.length : -1).toBe(3);
  });

  it('D7/D9: a skipped tail cannot revive pre-gap team membership', () => {
    const fixture = seedImplicitTeam(root);
    fs.appendFileSync(fixture.leadFile, 'corrupt synthetic tail\n');
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(0);
  });

  it('D9/D10: corrupt warnings are deduplicated and independent later launches recover', () => {
    const fixture = seedImplicitTeam(root);
    const original = fs.readFileSync(fixture.leadFile, 'utf8');
    fs.writeFileSync(fixture.leadFile, 'corrupt1\ncorrupt2\n' + original);
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const provider = createClaudeTeamProvider();
    for (let i = 0; i < 5; i++) expect(scan(provider, fixture).entries).toHaveLength(3);
    expect(warnings).toHaveBeenCalledTimes(1);
  });

  it('D10: multiple individual ids warn without leaking their surrounding result', () => {
    const fixture = seedImplicitTeam(root);
    const sidecar = fixture.sidecars[0];
    const marker = 'SYNTHETIC_PRIVATE_RESULT';
    fs.writeFileSync(fixture.leadFile, '');
    appendRecords(fixture.leadFile, sidecar.call, {
      type: 'user',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: sidecar.toolId,
            content: [{ type: 'text', text: `${marker}\nagent_id: aone\nagent_id: atwo\n` }],
          },
        ],
      },
    });
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reader = new ClaudeTeamEvidence();
    reader.read(fixture.leadFile);
    reader.read(fixture.leadFile);
    expect(
      warnings.mock.calls.some((args) => String(args[0]).includes('agent-result-multiple-ids')),
    ).toBe(true);
    expect(JSON.stringify(warnings.mock.calls)).not.toContain(marker);
  });

  it('D10: warning deduplication has a hard lifetime bound', () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const diagnostics = new ClaudeTeamDiagnostics();
    for (let i = 0; i < TEAM_DIAGNOSTIC_LIMIT * 3; i++)
      diagnostics.warn('registry-rejected', `session-${i}`);
    diagnostics.warn('registry-rejected', 'session-0');
    expect(warnings).toHaveBeenCalledTimes(TEAM_DIAGNOSTIC_LIMIT);
  });

  it('B2: 500 untagged historical sessions do not trigger repeated content reads', () => {
    const fixture = seedImplicitTeam(root);
    for (let i = 0; i < 500; i++) {
      const id = i.toString(16).padStart(8, '0');
      fs.writeFileSync(
        path.join(fixture.project, `${id}-1111-4111-8111-111111111111.jsonl`),
        JSON.stringify({ type: 'user', message: { content: 'Synthetic historical text' } }) + '\n',
      );
    }
    const provider = createClaudeTeamProvider();
    scan(provider, fixture);
    scan(provider, fixture);
    vi.mocked(fs.readSync).mockClear();
    scan(provider, fixture);
    expect(vi.mocked(fs.readSync).mock.calls).toHaveLength(0);
  });
  function withRuntime(
    fixture: ReturnType<typeof seedImplicitTeam>,
    body: (store: AgentStateStore, runtime: AgentRuntime, scan: () => void) => void,
  ) {
    const store = new AgentStateStore();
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
    const runtime = new AgentRuntime(store, {
      ...claudeProvider,
      team: createClaudeTeamProvider(),
    });
    runtime.registerAgent(fixture.session, 1);
    const scan = () =>
      scanAllTeammateFiles(
        store.nextAgentId,
        store,
        runtime.fileWatchers,
        runtime.pollingTimers,
        runtime.waitingTimers,
        runtime.permissionTimers,
        () => store.persist(),
      );
    try {
      body(store, runtime, scan);
    } finally {
      runtime.stop();
    }
  }

  it('D3: registry disappearance needs two passes and preserves the director hook route', () => {
    const fixture = seedImplicitTeam(root);
    withRuntime(fixture, (store, runtime, scan) => {
      scan();
      expect(store.size).toBe(4);
      fs.unlinkSync(fixture.configPath);
      expect(scanTeamConfigsForRemovals(store)).toEqual([]);
      for (const id of scanTeamConfigsForRemovals(store)) runtime.removeTeammate(id, 'team-config');
      expect(store.size).toBe(1);
      runtime.handleHookEvent('claude', {
        hook_event_name: 'PreToolUse',
        session_id: fixture.session,
        tool_name: 'Read',
        tool_input: {},
      });
      expect(store.get(1)?.currentHookToolName).toBe('Read');
      scan();
      expect(store.size).toBe(1);
    });
  });

  it('B3: a non-registry dismissal cannot immediately readopt the same transcript', () => {
    const fixture = seedImplicitTeam(root);
    withRuntime(fixture, (store, runtime, scan) => {
      scan();
      const member = [...store.values()].find((a) => a.agentName === 'developer')!;
      runtime.removeTeammate(member.id, 'user-dismissal');
      scan();
      expect(store.size).toBe(3);
      expect([...store.values()].some((a) => a.agentName === 'developer')).toBe(false);
    });
  });

  it('B1: file-index LRU eviction requires recovery and retains uniqueness guarantees', () => {
    const fixture = seedImplicitTeam(root);
    appendRecords(fixture.leadFile, spawnResult(fixture.sidecars[0].toolId, 'aconflict'));
    const reader = new ClaudeTeamEvidence();
    expect(reader.read(fixture.leadFile).status).toBe('invalid');
    for (let i = 0; i < 1025; i++) {
      const file = path.join(fixture.project, `history-${i}.jsonl`);
      fs.writeFileSync(file, JSON.stringify({ type: 'user' }) + '\n');
      reader.read(file, true);
    }
    expect((reader as unknown as { files: Map<string, unknown> }).files.size).toBeLessThanOrEqual(
      1024,
    );
    expect(reader.read(fixture.leadFile).status).toBe('invalid');
  });

  it('D3: a legacy sidecar without its registry cannot be adopted as a persistent teammate', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(fixture.leadFile, '');
    fs.unlinkSync(fixture.configPath);
    const file = path.join(path.dirname(fixture.sidecars[0].file), 'agent-legacy.jsonl');
    fs.writeFileSync(file, '');
    fs.writeFileSync(
      file.replace(/\.jsonl$/, '.meta.json'),
      JSON.stringify({ agentType: 'worker' }),
    );
    withRuntime(fixture, (store, _runtime, scan) => {
      store.get(1)!.teamName = fixture.team;
      scan();
      expect(store.size).toBe(1);
    });
  });
  it('D3: a full historical registry with opaque harness id requires explicit legacy ownership proof', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(
      fixture.configPath,
      JSON.stringify({
        ...fixture.config,
        leadSessionId: 'old-harness-id',
        members: fixture.config.members.map((m) => ({ ...m, isActive: m.name !== 'qa' })),
      }),
    );
    const provider = createClaudeTeamProvider();
    expect(provider.readTeamMembership!(fixture.team, fixture.session).status).toBe('invalid');
    fs.writeFileSync(fixture.leadFile, '');
    appendRecords(fixture.leadFile, spawnCall('legacy-call', 'qa'), {
      type: 'user',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'legacy-call',
            content: `agent_id: qa@${fixture.team}`,
          },
        ],
      },
    });
    provider.getTeamMetadataForSession(fixture.leadFile);
    const membership = provider.readTeamMembership!(fixture.team, fixture.session);
    expect(membership.status).toBe('ready');
    if (membership.status === 'ready') expect(membership.members.has('qa')).toBe(false);
  });
  it('D7: an incomplete multibyte tail cannot expose pre-tail membership proof', () => {
    const fixture = seedImplicitTeam(root);
    const reader = new ClaudeTeamEvidence();
    expect(reader.read(fixture.leadFile).status).toBe('ready');
    fs.appendFileSync(fixture.leadFile, Buffer.from([0xf0, 0x9f]));
    expect(reader.read(fixture.leadFile).status).toBe('pending');
  });
  it('D4: an explicit teammate sidecar missing its team is contradictory, not ordinary work', () => {
    const fixture = seedImplicitTeam(root);
    const newId = 'adeveloper-unresolved-teammate';
    const file = path.join(path.dirname(fixture.sidecars[0].file), `agent-${newId}.jsonl`);
    fs.writeFileSync(file, '');
    const meta = { ...fixture.sidecars[0].meta, teamName: undefined };
    fs.writeFileSync(file.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(meta));
    appendRecords(
      fixture.leadFile,
      spawnCall('new-developer', 'developer'),
      spawnResult('new-developer', newId),
    );
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(0);
  });

  it('D4: supported async result blocks do not become unresolved implicit team evidence', () => {
    const fixture = seedImplicitTeam(root);
    appendRecords(fixture.leadFile, spawnCall('async-helper', 'helper'), {
      type: 'user',
      message: {
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'async-helper',
            content: [
              { type: 'text', text: 'Synthetic metadata header' },
              { type: 'text', text: 'Async agent launched successfully.\nagentId: ahelper' },
            ],
          },
        ],
      },
    });
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(3);
  });
  it('D7: tiny appends retain bounded buffer pages rather than a growing string-object list', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(
      fixture.leadFile,
      JSON.stringify({ type: 'user', message: { content: 'x'.repeat(5000) } }) + '\n',
    );
    const reader = new ClaudeTeamEvidence();
    for (let i = 0; i < 200; i++) reader.read(fixture.leadFile, false, { remaining: 17 });
    const states = (
      reader as unknown as { files: Map<string, { partial: Buffer[]; partialBytes: number }> }
    ).files;
    for (const state of states.values()) {
      expect(state.partial.length).toBeLessThanOrEqual(16);
      expect(state.partial.reduce((bytes, page) => bytes + page.byteLength, 0)).toBeLessThanOrEqual(
        TEAM_EVIDENCE_LINE_BYTES,
      );
      expect(state.partialBytes).toBeGreaterThan(3000);
    }
  });
  it('D6: truncation after a concurrent append invalidates even the preserved prefix cursor', () => {
    const fixture = seedImplicitTeam(root);
    fs.writeFileSync(fixture.leadFile, '\n'.repeat(3 * TEAM_EVIDENCE_READ_BYTES));
    const originalSize = fs.statSync(fixture.leadFile).size;
    const original = vi.mocked(fs.fstatSync).getMockImplementation()!;
    let stats = 0;
    try {
      vi.mocked(fs.fstatSync).mockImplementation((...args: Parameters<typeof fs.fstatSync>) => {
        if (++stats === 2) fs.appendFileSync(fixture.leadFile, '\n'.repeat(10));
        return original(...args);
      });
      const reader = new ClaudeTeamEvidence();
      expect(reader.read(fixture.leadFile).status).toBe('pending');
      fs.truncateSync(fixture.leadFile, originalSize);
      vi.mocked(fs.readSync).mockClear();
      reader.read(fixture.leadFile);
      const positions = vi
        .mocked(fs.readSync)
        .mock.calls.filter((args) => Number((args as unknown[])[3]) > 64)
        .map((args) => Number((args as unknown[])[4]));
      expect(positions).toEqual([0]);
    } finally {
      vi.mocked(fs.fstatSync).mockImplementation(original);
    }
  });
  it('D4/D9: invalid full evidence cannot expose a modern sidecar through legacy fallback', () => {
    const fixture = seedImplicitTeam(root);
    const sidecar = fixture.sidecars[0];
    fs.writeFileSync(sidecar.metaPath, JSON.stringify({ ...sidecar.meta, teamName: undefined }));
    appendRecords(fixture.leadFile, spawnResult(sidecar.toolId, 'aconflicting-id'));
    expect(scan(createClaudeTeamProvider(), fixture).entries).toHaveLength(0);
  });
  it.each([
    { leadAgentId: 5, leadSessionId: 'foreign-opaque' },
    { leadAgentId: undefined, leadSessionId: 'foreign-opaque' },
    { leadAgentId: 5, leadSessionId: undefined },
  ])(
    'D3: malformed/incomplete modern ownership cannot fall back to legacy removal %j',
    (overrides) => {
      const fixture = seedImplicitTeam(root);
      fs.writeFileSync(fixture.configPath, JSON.stringify({ ...fixture.config, ...overrides }));
      expect(
        createClaudeTeamProvider().readTeamMembership!(fixture.team, fixture.session).status,
      ).toBe('invalid');
    },
  );
});
