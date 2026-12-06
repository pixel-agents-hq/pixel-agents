import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { restoredAgentInit, toPersistedAgent } from '../src/agentPersistence.js';
import { AgentRuntime } from '../src/agentRuntime.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { scanAllTeammateFiles, scanTeamConfigsForRemovals } from '../src/fileWatcher.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { ClaudeLargeJsonLine } from '../src/providers/hook/claude/claudeLargeJsonLine.js';
import { ClaudeTeamEvidence } from '../src/providers/hook/claude/claudeTeamEvidence.js';
import { createClaudeTeamProvider } from '../src/providers/hook/claude/claudeTeamProvider.js';
import { processTranscriptLine } from '../src/transcriptParser.js';
import {
  appendRecords,
  seedImplicitTeam,
  spawnCall,
  spawnResult,
} from './fixtures/claudeImplicitTeam.js';

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-v4-'));
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

it.each([false, true])(
  'V3-A: historical UUID ownership requires director proof and team prefix (missing member=%s)',
  (missing) => {
    const f = seedImplicitTeam(root);
    const historical = '12345678-3456-4789-8abc-0123456789ab';
    const team = 'session-12345678';
    const configPath = path.join(root, '.claude/teams', team, 'config.json');
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const registry = {
      name: team,
      leadSessionId: historical,
      leadAgentId: `team-lead@${team}`,
      members: missing ? [] : [{ name: 'qa', agentId: `qa@${team}`, isActive: false }],
    };
    fs.writeFileSync(configPath, JSON.stringify(registry));
    const provider = createClaudeTeamProvider();
    expect(provider.readTeamMembership!(team, f.session).status).toBe('invalid');
    fs.writeFileSync(f.leadFile, '');
    appendRecords(f.leadFile, spawnCall('legacy', 'qa'), {
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'legacy', content: `agent_id: qa@${team}` }],
      },
    });
    provider.getTeamMetadataForSession(f.leadFile);
    const result = provider.readTeamMembership!(team, f.session);
    expect(result.status).toBe('ready');
    if (result.status === 'ready') expect([...result.members]).toEqual([]);
    fs.writeFileSync(
      configPath,
      JSON.stringify({ ...registry, leadSessionId: '87654321-3456-4789-8abc-0123456789ab' }),
    );
    expect(provider.readTeamMembership!(team, f.session).status).toBe('invalid');
    expect(provider.discoverTeammates(f.project, f.session, team)).toEqual([]);
  },
);

it('V3-B: 1100 header queries cannot evict a recovering 3 MiB director', () => {
  const f = seedImplicitTeam(root);
  const tail = fs.readFileSync(f.leadFile);
  const line = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(4096) } }) + '\n';
  fs.writeFileSync(f.leadFile, line.repeat(Math.ceil((3 * 1024 * 1024) / line.length)));
  fs.appendFileSync(f.leadFile, tail);
  const reader = new ClaudeTeamEvidence();
  const histories = Array.from({ length: 1100 }, (_, i) => path.join(root, `history-${i}.jsonl`));
  for (const file of histories) fs.writeFileSync(file, line);
  const passes = Math.ceil(fs.statSync(f.leadFile).size / (1024 * 1024)) + 1;
  let result = reader.read(f.leadFile);
  for (let pass = 1; pass < passes && result.status !== 'ready'; pass++) {
    for (const file of histories) reader.read(file, true);
    result = reader.read(f.leadFile);
  }
  expect(result.status).toBe('ready');
  if (result.status === 'ready') expect(result.launches).toHaveLength(3);
});

function recover(reader: ClaudeTeamEvidence, file: string) {
  let result = reader.read(file);
  for (let i = 0; i < 10 && result.status === 'pending'; i++) result = reader.read(file);
  return result;
}

it.each([false, true])(
  'V3-C: a structurally valid 2 MiB line preserves prior launches (escaped text=%s)',
  (escaped) => {
    const f = seedImplicitTeam(root);
    const record = JSON.stringify({ type: 'user', message: { content: 'é'.repeat(1024 * 1024) } });
    fs.appendFileSync(
      f.leadFile,
      (escaped ? record.replace('content', '\\u0063ontent') : record) + '\n',
    );
    const result = recover(new ClaudeTeamEvidence(), f.leadFile);
    expect(result.status).toBe('ready');
    if (result.status === 'ready') expect(result.launches).toHaveLength(3);
  },
);

it.each([
  '{"type":"user","message":{"content":"' + 'x'.repeat(2 * 1024 * 1024) + '"}',
  '{"padding":"' + 'x'.repeat(2 * 1024 * 1024) + '","te\\u0061mName":"foreign"}',
  '{"padding":"' +
    'x'.repeat(2 * 1024 * 1024) +
    '","message":{"content":[{"type":"tool_\\u0075se"}]}}',
])('V3-C: corrupt or escaped identity-bearing large records retain a barrier (%#)', (line) => {
  const f = seedImplicitTeam(root);
  fs.appendFileSync(f.leadFile, line + '\n');
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const result = recover(new ClaudeTeamEvidence(), f.leadFile);
  expect(result.status).toBe('ready');
  if (result.status === 'ready') expect(result.launches).toEqual([]);
  expect(
    warnings.mock.calls.some((args) => String(args[0]).includes('oversized-line-skipped')),
  ).toBe(true);
});

it('V3-C: identity conflicts after a harmless oversized line remain invalid', () => {
  const f = seedImplicitTeam(root);
  appendRecords(f.leadFile, { type: 'user', message: { content: 'x'.repeat(2 * 1024 * 1024) } });
  const sidecar = f.sidecars[0];
  appendRecords(f.leadFile, {
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: sidecar.toolId, content: 'agent_id: aconflict' },
      ],
    },
  });
  expect(recover(new ClaudeTeamEvidence(), f.leadFile).status).toBe('invalid');
});

it.each([
  { name: 'qa', flag: false, text: 'agent_id: qa@session-other' },
  { name: '', flag: undefined, text: 'agent_id: qa@session-other' },
  { name: 'developer', flag: undefined, text: 'agent_id: qa@session-other' },
  { name: 'qa', flag: undefined, text: 'The quoted text is agent_id: qa@session-other' },
  { name: 'qa', flag: undefined, text: '> agent_id: qa@session-other' },
])('V3-D: rejects uncorroborated legacy result %#', ({ name, flag, text }) => {
  const f = seedImplicitTeam(root);
  fs.writeFileSync(f.leadFile, '');
  appendRecords(f.leadFile, spawnCall('legacy', name, flag), {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'legacy', content: text }] },
  });
  const result = recover(new ClaudeTeamEvidence(), f.leadFile);
  expect(result.status).toBe('ready');
  if (result.status === 'ready') expect(result.legacyTeams).toEqual([]);
});

function runtimeFixture(
  f: ReturnType<typeof seedImplicitTeam>,
  body: (store: AgentStateStore, runtime: AgentRuntime, scan: () => void) => void,
) {
  const store = new AgentStateStore();
  store.nextAgentId.current = 10;
  store.set(
    1,
    createAgentState({
      id: 1,
      sessionId: f.session,
      projectDir: f.project,
      jsonlFile: f.leadFile,
      isExternal: true,
    }),
  );
  const runtime = new AgentRuntime(store, { ...claudeProvider, team: createClaudeTeamProvider() });
  runtime.registerAgent(f.session, 1);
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

it('QA5/6: exact modern runtime waits for registry, then identifies four characters and preserves director routing', () => {
  const f = seedImplicitTeam(root);
  fs.unlinkSync(f.configPath);
  runtimeFixture(f, (store, runtime, scan) => {
    scan();
    expect(store.size).toBe(1);
    fs.writeFileSync(f.configPath, JSON.stringify(f.config));
    scan();
    expect(store.size).toBe(4);
    expect([...store.values()].filter((a) => a.isTeamLead).map((a) => a.id)).toEqual([1]);
    expect(
      [...store.values()]
        .filter((a) => a.leadAgentId === 1)
        .map((a) => a.agentName)
        .sort(),
    ).toEqual(['developer', 'qa', 'security']);
    assertRouting(runtime, store, f.session);
  });
});

it('QA7: one task id cannot be associated with two tool_use_ids', () => {
  const f = seedImplicitTeam(root);
  appendRecords(
    f.leadFile,
    spawnCall('second-call', 'developer'),
    spawnResult('second-call', f.sidecars[0].taskId),
  );
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(recover(new ClaudeTeamEvidence(), f.leadFile).status).toBe('invalid');
  expect(warnings.mock.calls.some((args) => String(args[0]).includes('identity-conflict'))).toBe(
    true,
  );
});

it('QA8: sidecars may omit taskKind and spawnDepth while preserving all required identities', () => {
  const f = seedImplicitTeam(root);
  for (const sidecar of f.sidecars)
    fs.writeFileSync(
      sidecar.metaPath,
      JSON.stringify({ ...sidecar.meta, taskKind: undefined, spawnDepth: undefined }),
    );
  expect(createClaudeTeamProvider().discoverTeammates(f.project, f.session)).toHaveLength(3);
});

it('QA9/11: incompatible director backend rejects admission with registry-rejected diagnostic', () => {
  const f = seedImplicitTeam(root);
  fs.writeFileSync(
    f.configPath,
    JSON.stringify({
      ...f.config,
      members: f.config.members.map((m) => ({
        ...m,
        backendType: m.name === 'team-lead' ? 'tmux' : m.backendType,
      })),
    }),
  );
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(createClaudeTeamProvider().discoverTeammates(f.project, f.session)).toEqual([]);
  expect(warnings.mock.calls.some((args) => String(args[0]).includes('registry-rejected'))).toBe(
    true,
  );
});

it('QA10: individual agent_id in the second text block is correlated', () => {
  const f = seedImplicitTeam(root);
  fs.writeFileSync(f.leadFile, '');
  for (const sidecar of f.sidecars) {
    const result = spawnResult(sidecar.toolId, sidecar.taskId);
    result.message.content[0].content.unshift({ type: 'text', text: 'Synthetic header' });
    appendRecords(f.leadFile, sidecar.call, result);
  }
  expect(createClaudeTeamProvider().discoverTeammates(f.project, f.session)).toHaveLength(3);
});

it('QA13: invalid team path cannot escape registry root or block later valid peers', () => {
  const f = seedImplicitTeam(root);
  const first = f.sidecars[0];
  fs.writeFileSync(first.metaPath, JSON.stringify({ ...first.meta, teamName: '../../outside' }));
  const reads = vi.spyOn(fs, 'readFileSync');
  const provider = createClaudeTeamProvider();
  expect(
    provider
      .discoverTeammates(f.project, f.session)
      .map((e) => e.teammateName)
      .sort(),
  ).toEqual(['qa', 'security']);
  expect(reads.mock.calls.some(([file]) => String(file).includes('outside'))).toBe(false);
});

it('QA14: fresh recovery with persisted characters after a harmless oversized line preserves identity and routing', () => {
  const f = seedImplicitTeam(root);
  appendRecords(f.leadFile, { type: 'user', message: { content: 'x'.repeat(2 * 1024 * 1024) } });
  runtimeFixture(f, (store, runtime, scan) => {
    for (let i = 0; i < 4; i++) scan();
    expect(store.size).toBe(4);
    const previous = [...store.values()].filter((a) => a.leadAgentId === 1).map((a) => ({ ...a }));
    const persisted = JSON.parse(JSON.stringify([...store.values()].map(toPersistedAgent)));
    runtime.stop();
    store.clear();
    for (const saved of persisted)
      store.set(saved.id, createAgentState({ ...restoredAgentInit(saved), isExternal: true }));
    const restarted = new AgentRuntime(store, {
      ...claudeProvider,
      team: createClaudeTeamProvider(),
    });
    restarted.registerAgent(f.session, 1);
    try {
      for (let i = 0; i < 4; i++)
        scanAllTeammateFiles(
          store.nextAgentId,
          store,
          restarted.fileWatchers,
          restarted.pollingTimers,
          restarted.waitingTimers,
          restarted.permissionTimers,
          () => store.persist(),
        );
      expect(store.size).toBe(4);
      expect(previous.map((a) => a.id).sort()).toEqual(
        [...store.values()]
          .filter((a) => a.leadAgentId === 1)
          .map((a) => a.id)
          .sort(),
      );
      assertRouting(restarted, store, f.session);
    } finally {
      restarted.stop();
    }
  });
});

it.each([false, true])(
  'V3-D: runtime cannot switch a confirmed modern team from a legacy result (foreground=%s)',
  (foreground) => {
    const f = seedImplicitTeam(root);
    runtimeFixture(f, (store, runtime, scan) => {
      scan();
      const call = spawnCall('legacy', 'qa', foreground ? false : undefined);
      processTranscriptLine(
        1,
        JSON.stringify(call),
        store,
        runtime.waitingTimers,
        runtime.permissionTimers,
      );
      processTranscriptLine(
        1,
        JSON.stringify({
          type: 'user',
          message: {
            content: [
              { type: 'tool_result', tool_use_id: 'legacy', content: 'agent_id: qa@session-other' },
            ],
          },
        }),
        store,
        runtime.waitingTimers,
        runtime.permissionTimers,
      );
      expect(store.get(1)!.teamName).toBe(f.team);
      expect(store.size).toBe(4);
      assertRouting(runtime, store, f.session);
    });
  },
);

it('V3-C: structural classification is invariant under every chunk boundary, including JSON escapes', () => {
  const harmless =
    '{"type":"assistant","message":{"content":[{"type":"text","text":"\\u0061 \\\" tool_use"}]},"n":-1.25e+2,"ok":true,"v":null}';
  const sensitive = harmless.replace('"n"', '"te\\u0061mName"');
  for (const [text, expected] of [
    [harmless, true],
    [sensitive, false],
  ] as const) {
    for (let boundary = 0; boundary <= text.length; boundary++) {
      const classifier = new ClaudeLargeJsonLine();
      classifier.write(text.slice(0, boundary));
      classifier.write(text.slice(boundary));
      expect(classifier.harmless()).toBe(expected);
    }
  }
});

it('V3-B: incomplete-line reservations are globally bounded and deferred files recover after release', () => {
  const reader = new ClaudeTeamEvidence();
  const files = Array.from({ length: 33 }, (_, i) => path.join(root, `partial-${i}.jsonl`));
  const prefix = '{"type":"user","message":{"content":"';
  for (const file of files) {
    fs.writeFileSync(file, prefix + 'x'.repeat(1024 * 1024 - prefix.length));
    reader.read(file);
  }
  const states = (reader as unknown as { files: Map<string, { partial: Buffer[] }> }).files;
  expect(
    [...states.values()].reduce(
      (sum, state) => sum + state.partial.reduce((n, b) => n + b.length, 0),
      0,
    ),
  ).toBeLessThanOrEqual(32 * 1024 * 1024);
  expect(states.has(`full:${files[32]}`)).toBe(false);
  fs.appendFileSync(files[0], '"}}\n');
  expect(reader.read(files[0]).status).toBe('ready');
  fs.appendFileSync(files[32], '"}}\n');
  expect(recover(reader, files[32]).status).toBe('ready');
});

function assertRouting(runtime: AgentRuntime, store: AgentStateStore, session: string) {
  runtime.handleHookEvent('claude', {
    hook_event_name: 'PreToolUse',
    session_id: session,
    tool_name: 'Read',
    tool_use_id: 'routing-check',
    tool_input: { file_path: '/synthetic/routing.ts' },
  });
  expect(store.get(1)!.currentHookToolName).toBe('Read');
  expect(
    [...store.values()].filter((a) => a.id !== 1).some((a) => a.currentHookToolName === 'Read'),
  ).toBe(false);
}

it('V3-B: an exhausted read budget neither creates indexes nor evicts recovered evidence', () => {
  const f = seedImplicitTeam(root);
  const reader = new ClaudeTeamEvidence();
  expect(reader.read(f.leadFile).status).toBe('ready');
  const states = (reader as unknown as { files: Map<string, unknown> }).files;
  const before = [...states];
  for (let i = 0; i < 1100; i++)
    expect(reader.read(path.join(root, `unused-${i}`), true, { remaining: 0 }).status).toBe(
      'pending',
    );
  expect([...states]).toEqual(before);
  expect(reader.read(f.leadFile).status).toBe('ready');
});

it.each([
  '{}',
  '{"n":0}',
  '{"n":-0.01E-2}',
  '{"v":[true,false,null,{},[]]}',
  '{"a":"\\u0061\\n\\t\\b\\r\\f\\/\\\\\\\""}',
])('V3-C: harmless structural JSON accepted: %s', (text) => {
  const classifier = new ClaudeLargeJsonLine();
  for (const c of text) classifier.write(c);
  expect(classifier.harmless()).toBe(true);
});

it.each([
  '{"v":01}',
  '{"v":1e}',
  '{"v":.1}',
  '{"v":truefalse}',
  '{"v":True}',
  '{"v":[1,]}',
  '{"v":1,}',
  '{"v" 1}',
  '{}{}',
  '{"v":"\\q"}',
  '{"v":"\\u00xz"}',
  '{"v":"unclosed}',
  '{"v":"raw\tcontrol"}',
  '{"v":NaN}',
  '{"v":1}\u00a0',
])('V3-C: malformed structural JSON cannot remove an identity barrier: %s', (text) => {
  const classifier = new ClaudeLargeJsonLine();
  for (const c of text) classifier.write(c);
  expect(classifier.harmless()).toBe(false);
});

it('V3-B: incomplete director recovery is protected from competing full indexes', () => {
  const f = seedImplicitTeam(root);
  const tail = fs.readFileSync(f.leadFile);
  const line = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(4096) } }) + '\n';
  fs.writeFileSync(f.leadFile, line.repeat(800));
  fs.appendFileSync(f.leadFile, tail);
  const reader = new ClaudeTeamEvidence();
  expect(reader.read(f.leadFile).status).toBe('pending');
  for (let i = 0; i < 1100; i++) {
    const file = path.join(root, `competing-${i}.jsonl`);
    fs.writeFileSync(file, line);
    reader.read(file);
  }
  expect(recover(reader, f.leadFile).status).toBe('ready');
});

it.each([
  { name: 'qa', flag: false, text: 'agent_id: qa@session-other' },
  { name: '', flag: undefined, text: 'agent_id: qa@session-other' },
  { name: 'developer', flag: undefined, text: 'agent_id: qa@session-other' },
  { name: 'qa', flag: undefined, text: 'The quoted text is agent_id: qa@session-other' },
  { name: 'qa', flag: undefined, text: '> agent_id: qa@session-other' },
])('V3-D: live parser rejects uncorroborated legacy result %#', ({ name, flag, text }) => {
  const f = seedImplicitTeam(root);
  fs.writeFileSync(f.leadFile, '');
  runtimeFixture(f, (store, runtime) => {
    processTranscriptLine(
      1,
      JSON.stringify(spawnCall('legacy', name, flag)),
      store,
      runtime.waitingTimers,
      runtime.permissionTimers,
    );
    processTranscriptLine(
      1,
      JSON.stringify({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'legacy', content: text }] },
      }),
      store,
      runtime.waitingTimers,
      runtime.permissionTimers,
    );
    expect(store.get(1)!.teamName).toBeUndefined();
    expect(store.get(1)!.isTeamLead).not.toBe(true);
  });
});

it('registered last-member departure demotes the director and reactivation restores LEAD without changing routing or duplicating characters', () => {
  const f = seedImplicitTeam(root);
  const leadMember = f.config.members.find((member) => member.name === 'team-lead')!;
  const specialist = f.config.members.find((member) => member.name === 'qa')!;
  const registeredTeam = { ...f.config, members: [leadMember, specialist] };
  fs.writeFileSync(f.configPath, JSON.stringify(registeredTeam));
  runtimeFixture(f, (store, runtime, scan) => {
    scan();
    const director = store.get(1)!;
    const session = director.sessionId;
    expect(store.size).toBe(2);
    expect(director.isTeamLead).toBe(true);
    expect([...store.values()].filter((a) => a.leadAgentId === 1).map((a) => a.agentName)).toEqual([
      'qa',
    ]);
    fs.writeFileSync(f.configPath, JSON.stringify({ ...registeredTeam, members: [leadMember] }));
    const removed = scanTeamConfigsForRemovals(store);
    expect(removed).toHaveLength(1);
    expect(store.get(removed[0])!.agentName).toBe('qa');
    runtime.removeTeammate(removed[0], 'team-config');
    expect(store.size).toBe(1);
    expect(store.get(1)).toBe(director);
    expect(director.sessionId).toBe(session);
    expect(director.teamName).toBe(f.team);
    expect(director.isTeamLead).toBeUndefined();
    assertRouting(runtime, store, session);
    expect(director.isTeamLead).toBeUndefined();
    fs.writeFileSync(f.configPath, JSON.stringify(registeredTeam));
    scan();
    scan();
    expect(store.size).toBe(2);
    expect(store.get(1)).toBe(director);
    expect(director.sessionId).toBe(session);
    expect([...store.values()].filter((a) => a.isTeamLead).map((a) => a.id)).toEqual([1]);
    expect([...store.values()].filter((a) => a.leadAgentId === 1).map((a) => a.agentName)).toEqual([
      'qa',
    ]);
    runtime.handleHookEvent('claude', {
      hook_event_name: 'PreToolUse',
      session_id: session,
      tool_name: 'Write',
      tool_input: { file_path: '/synthetic/reactivated.ts' },
    });
    expect(director.currentHookToolName).toBe('Write');
    expect(
      [...store.values()].filter((a) => a.id !== 1).some((a) => a.currentHookToolName === 'Write'),
    ).toBe(false);
  });
});
