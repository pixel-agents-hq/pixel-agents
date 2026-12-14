import { describe, expect, it, vi } from 'vitest';

import { resendAgentActivity } from '../src/agentActivityResend.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { TOOL_DONE_DELAY_MS } from '../src/constants.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { processTranscriptLine, setHookProvider } from '../src/transcriptParser.js';
import type { AgentState } from '../src/types.js';

function createTestAgent(overrides: Partial<AgentState> = {}): AgentState {
  return {
    id: 0,
    sessionId: 'test-session',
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

describe('resendAgentActivity', () => {
  it('sends messages in order: team info, tools, waiting, context', () => {
    const store = new AgentStateStore();
    store.set(
      1,
      createTestAgent({
        id: 1,
        teamName: 'test-team',
        activeToolStatuses: new Map([['tool-1', 'Running']]),
        activeToolNames: new Map([['tool-1', 'Bash']]),
        isWaiting: true,
        contextTokens: 50_000,
      }),
    );
    const sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);

    expect(sent.map((m) => m.type)).toEqual([
      'agentTeamInfo',
      'agentToolStart',
      'agentStatus',
      'agentContextUsage',
    ]);
  });

  it('includes basic fields for regular tools', () => {
    const store = new AgentStateStore();
    store.set(
      1,
      createTestAgent({
        id: 1,
        activeToolStatuses: new Map([['tool-1', 'Running']]),
        activeToolNames: new Map([['tool-1', 'Bash']]),
      }),
    );
    const sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({
      type: 'agentToolStart',
      id: 1,
      toolId: 'tool-1',
      status: 'Running',
      toolName: 'Bash',
    });
  });

  it('tells a connecting office an agent is active between two tools, and never one at rest', () => {
    setHookProvider(claudeProvider);
    vi.useFakeTimers();
    try {
      const store = new AgentStateStore();
      store.set(1, createTestAgent({ id: 1 }));
      store.set(2, createTestAgent({ id: 2 }));
      // What an office already open is told, and what a new one is replayed.
      const live: Array<Record<string, unknown>> = [];
      store.on('broadcast', (m) => live.push(m as Record<string, unknown>));
      const statusOf = (msgs: Array<Record<string, unknown>>, id: number) =>
        msgs.filter((m) => m.type === 'agentStatus' && m.id === id).at(-1)?.status;
      const replay = () => {
        const sent: Array<Record<string, unknown>> = [];
        resendAgentActivity((msg) => sent.push(msg), store);
        return sent;
      };
      const parse = (record: unknown) =>
        processTranscriptLine(1, JSON.stringify(record), store, new Map(), new Map());

      // Agent 1 ran a Read, and it finished: no live tool, the turn goes on.
      parse({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }] },
      });
      parse({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
      });
      expect(store.get(1)!.activeToolIds.size).toBe(0);
      expect(statusOf(live, 1)).toBe('active');
      expect(statusOf(replay(), 1)).toBe('active');
      // Agent 2 never had a turn: it restores at rest.
      expect(statusOf(replay(), 2)).toBeUndefined();

      // The turn ends: both offices hear it is waiting, and nothing says active.
      parse({ type: 'system', subtype: 'turn_duration', durationMs: 1 });
      expect(statusOf(live, 1)).toBe('waiting');
      expect(statusOf(replay(), 1)).toBe('waiting');
    } finally {
      vi.useRealTimers();
    }
  });

  it('carries a live permission wait, so a reconnect keeps the bubble', () => {
    const store = new AgentStateStore();
    store.set(
      1,
      createTestAgent({
        id: 1,
        permissionSent: true,
        activeToolStatuses: new Map([['tool-1', 'Running']]),
        activeToolNames: new Map([['tool-1', 'Bash']]),
      }),
    );
    store.set(
      2,
      createTestAgent({
        id: 2,
        activeToolStatuses: new Map([['tool-2', 'Running']]),
        activeToolNames: new Map([['tool-2', 'Bash']]),
      }),
    );
    const sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);

    expect(sent.find((m) => m.id === 1)?.permissionActive).toBe(true);
    expect(sent.find((m) => m.id === 2)?.permissionActive).toBeUndefined();
  });

  // Hooks announce a tool under an id of their own (`hook-<ts>`); a replay
  // names it by its transcript id, the only one the server keeps. An office
  // that reloaded while a question dialog was open held that tool, flagged as
  // a permission wait, and never heard it finish: its agent stayed amber
  // after the answer, for the rest of the turn.
  it.each([
    ['hooks flowing', true],
    ['no hooks', false],
  ])(
    'a tool replayed to a connecting office is announced done under the id it was replayed with (%s)',
    (_name, hookDelivered) => {
      setHookProvider(claudeProvider);
      vi.useFakeTimers();
      try {
        const store = new AgentStateStore();
        store.set(1, createTestAgent({ id: 1, hookDelivered }));
        const parse = (record: unknown) =>
          processTranscriptLine(1, JSON.stringify(record), store, new Map(), new Map());

        // The agent asks a question; the dialog is a permission request.
        parse({
          type: 'assistant',
          message: {
            content: [{ type: 'tool_use', id: 'toolu_q', name: 'AskUserQuestion', input: {} }],
          },
        });
        store.get(1)!.permissionSent = true;

        // An office connects while it is open: the tool, as a permission wait.
        const replayed: Array<Record<string, unknown>> = [];
        resendAgentActivity((msg) => replayed.push(msg), store);
        expect(replayed.find((m) => m.type === 'agentToolStart')).toMatchObject({
          toolId: 'toolu_q',
          permissionActive: true,
        });

        // The user answers: that office hears the tool it holds is done.
        const live: Array<Record<string, unknown>> = [];
        store.on('broadcast', (m) => live.push(m as Record<string, unknown>));
        parse({
          type: 'user',
          message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_q', content: 'ok' }] },
        });
        vi.advanceTimersByTime(TOOL_DONE_DELAY_MS);
        expect(live).toContainEqual({ type: 'agentToolDone', id: 1, toolId: 'toolu_q' });
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('handles background tools with flags and promoted skip logic', () => {
    const store = new AgentStateStore();
    // Lead with three background tools: unnamed, named spawn, and promoted
    store.set(
      1,
      createTestAgent({
        id: 1,
        // A teamed lead: the webview routes agentToolStart by the parent's
        // teamName, so the team message has to land before the tool replays or
        // a background spawn is routed as if the lead had no team.
        teamName: 'test-team',
        activeToolStatuses: new Map([
          ['bg-unnamed', 'Subtask: Unnamed'],
          ['bg-named', 'Subtask: Named'],
          ['bg-promoted', 'Subtask: Promoted'],
        ]),
        activeToolNames: new Map([
          ['bg-unnamed', 'Agent'],
          ['bg-named', 'Agent'],
          ['bg-promoted', 'Agent'],
        ]),
        backgroundSpawns: new Map([
          ['bg-unnamed', {}],
          ['bg-named', {}],
          ['bg-promoted', {}],
        ]),
        teammateSpawnToolIds: new Set(['bg-named']),
      }),
    );
    // Promoted teammate (should cause bg-promoted to be skipped)
    store.set(
      2,
      createTestAgent({
        id: 2,
        leadAgentId: 1,
        spawnToolUseId: 'bg-promoted',
        agentName: 'promoted-agent',
      }),
    );
    const sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);

    const toolStarts = sent.filter((m) => m.type === 'agentToolStart');
    expect(toolStarts).toHaveLength(2); // unnamed + named, NOT promoted

    // Team info first: the webview reads the parent's teamName to decide whether
    // a background agentToolStart becomes a Subtask sub-character, so a replay
    // that arrives before it is routed against stale team state.
    const teamIdx = sent.findIndex((m) => m.type === 'agentTeamInfo' && m.id === 1);
    const firstBgToolIdx = sent.findIndex((m) => m.type === 'agentToolStart' && m.id === 1);
    expect(teamIdx).toBeGreaterThanOrEqual(0);
    expect(teamIdx).toBeLessThan(firstBgToolIdx);

    // Unnamed: runInBackground=true, no isTeammateSpawn. toolName is required —
    // without it the webview cannot recreate the Subtask after agentToolsClear.
    const unnamed = toolStarts.find((t) => t.toolId === 'bg-unnamed');
    expect(unnamed).toMatchObject({ runInBackground: true, toolName: 'Agent' });
    expect(unnamed?.isTeammateSpawn).toBeUndefined();

    // Named: runInBackground=true, isTeammateSpawn=true, toolName present.
    const named = toolStarts.find((t) => t.toolId === 'bg-named');
    expect(named).toMatchObject({
      runInBackground: true,
      isTeammateSpawn: true,
      toolName: 'Agent',
    });
  });

  it('sends team info for any team field trigger, omits when none present', () => {
    // teamName trigger
    let store = new AgentStateStore();
    store.set(1, createTestAgent({ id: 1, teamName: 'my-team' }));
    let sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'agentTeamInfo', id: 1, teamName: 'my-team' });

    // agentName trigger (derived team)
    store = new AgentStateStore();
    store.set(2, createTestAgent({ id: 2, agentName: 'worker-1', leadAgentId: 1 }));
    sent = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'agentTeamInfo', id: 2, agentName: 'worker-1' });

    // isTeamLead trigger
    store = new AgentStateStore();
    store.set(3, createTestAgent({ id: 3, isTeamLead: true }));
    sent = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'agentTeamInfo', id: 3, isTeamLead: true });

    // No team fields: no message
    store = new AgentStateStore();
    store.set(4, createTestAgent({ id: 4 }));
    sent = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent.filter((m) => m.type === 'agentTeamInfo')).toHaveLength(0);
  });

  it('sends waiting status only when agent is waiting', () => {
    let store = new AgentStateStore();
    store.set(1, createTestAgent({ id: 1, isWaiting: true }));
    let sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toEqual([{ type: 'agentStatus', id: 1, status: 'waiting' }]);

    store = new AgentStateStore();
    store.set(2, createTestAgent({ id: 2, isWaiting: false }));
    sent = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toHaveLength(0);
  });

  it('sends context usage only when agent has tokens', () => {
    let store = new AgentStateStore();
    store.set(1, createTestAgent({ id: 1, contextTokens: 50_000, maxContextTokens: 200_000 }));
    let sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toEqual([
      { type: 'agentContextUsage', id: 1, contextTokens: 50_000, maxContextTokens: 200_000 },
    ]);

    store = new AgentStateStore();
    store.set(2, createTestAgent({ id: 2, contextTokens: 0, maxContextTokens: 200_000 }));
    sent = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toHaveLength(0);
  });

  it('re-sends a reported 0 (a cleared session): a real reading, not "none yet"', () => {
    const store = new AgentStateStore();
    store.set(
      1,
      createTestAgent({
        id: 1,
        contextTokens: 0,
        maxContextTokens: 200_000,
        contextReported: true,
      }),
    );
    const sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toEqual([
      { type: 'agentContextUsage', id: 1, contextTokens: 0, maxContextTokens: 200_000 },
    ]);
  });

  it('handles edge cases: empty store and multiple agents', () => {
    // Empty store
    let store = new AgentStateStore();
    let sent: Array<Record<string, unknown>> = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toHaveLength(0);

    // Multiple agents with different activity
    store = new AgentStateStore();
    store.set(
      1,
      createTestAgent({
        id: 1,
        activeToolStatuses: new Map([['tool-1', 'Running']]),
        activeToolNames: new Map([['tool-1', 'Bash']]),
      }),
    );
    store.set(2, createTestAgent({ id: 2, isWaiting: true }));
    sent = [];
    resendAgentActivity((msg) => sent.push(msg), store);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ type: 'agentToolStart', id: 1 });
    expect(sent[1]).toMatchObject({ type: 'agentStatus', id: 2, status: 'waiting' });
  });
});
