/**
 * Message shows of the CLI's own session messaging: a SendMessage call read
 * off an agent's transcript is shown to the open offices (`agentMessageShow`)
 * when its address names agents of the office — a session the CLI's records
 * name, else the sender's team mates by name, `team-lead` or `*`. Driven
 * through the transcript parser as the office reads a transcript, and through
 * the store's broadcasts as the offices are told.
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { HookProvider } from '../../core/src/provider.js';
import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import {
  broadcastMessageShow,
  gistOf,
  messageRecipients,
  showSessionMessage,
} from '../src/messageShow.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { sentMessage } from '../src/providers/hook/claude/sessionMessaging.js';
import { processTranscriptLine, setHookProvider } from '../src/transcriptParser.js';
import type { AgentState } from '../src/types.js';

type Messaging = NonNullable<HookProvider['sessionMessaging']>;

/** Session messaging as the CLI's records would answer it: `sessions` maps an address to its session. */
function fakeMessaging(sessions: Record<string, string> = {}): Messaging {
  return {
    toolName: 'SendMessage',
    deliveryNote: 'Left in its inbox.',
    addresses: () => new Map(),
    sessionOf: (address) => sessions[address] ?? null,
    sentMessage,
  };
}

describe('Message shows of session messages', () => {
  let store: AgentStateStore;
  let shows: Array<Record<string, unknown>>;

  beforeEach(() => {
    store = new AgentStateStore();
    shows = [];
    store.on('broadcast', (msg) => {
      if (msg.type === 'agentMessageShow') shows.push(msg);
    });
    return () => store.dispose();
  });

  /** An agent of the office in session `sessionId`. */
  function agent(id: number, sessionId: string, fields: Partial<AgentState> = {}): AgentState {
    const state = createAgentState({
      id,
      sessionId,
      projectDir: '/tmp/none',
      jsonlFile: `/tmp/none/${sessionId}.jsonl`,
      isExternal: false,
    });
    Object.assign(state, fields);
    store.set(id, state);
    return state;
  }
  const send = (messaging: Messaging, fromId: number, input: Record<string, unknown>) =>
    showSessionMessage(store, { sessionMessaging: messaging }, fromId, 'SendMessage', input);

  // ── Who a message reached ────────────────────────────────────

  it('reaches the agents running the session its address names', () => {
    agent(1, 'session-a');
    agent(2, 'session-b');
    agent(3, 'session-c');
    const messaging = fakeMessaging({
      'office-b': 'session-b',
      'uds:/tmp/cc-socks/c.sock': 'session-c',
    });

    send(messaging, 1, { to: 'office-b', message: 'the build is red' });
    send(messaging, 1, { to: 'uds:/tmp/cc-socks/c.sock', message: 'and yours?' });
    expect(shows).toEqual([
      { type: 'agentMessageShow', fromId: 1, toIds: [2], gist: 'the build is red' },
      { type: 'agentMessageShow', fromId: 1, toIds: [3], gist: 'and yours?' },
    ]);
  });

  it("a session's own agent only: never a Sub-agent or inline Teammate inside it, never the sender", () => {
    agent(1, 'session-a');
    agent(2, 'session-b');
    agent(3, 'session-b', { leadAgentId: 2 }); // inline Teammate in the lead's session
    agent(4, 'session-b', { spawnToolUseId: 'toolu_1' }); // background spawn child
    agent(5, 'session-c', { leadAgentId: 2 }); // Teammate with a session of its own
    const messaging = fakeMessaging({ 'office-a': 'session-a', 'office-b': 'session-b' });

    expect(messageRecipients(store, messaging, store.get(1)!, 'office-b')).toEqual([2]);
    expect(messageRecipients(store, messaging, store.get(1)!, 'office-a')).toEqual([]);
    expect(messageRecipients(store, fakeMessaging({ m: 'session-c' }), store.get(1)!, 'm')).toEqual(
      [5],
    );
  });

  it("an address no session answers to: the sender's team mates by name, `team-lead` and `*`", () => {
    agent(1, 'lead-session', { teamName: 'docs' });
    agent(2, 'mate-1', { leadAgentId: 1, agentName: 'researcher', teamName: 'docs' });
    agent(3, 'mate-2', { leadAgentId: 1, agentName: 'writer', teamName: 'docs' });
    agent(4, 'stranger', { agentName: 'writer' }); // not of the team
    const messaging = fakeMessaging();
    const reached = (fromId: number, address: string) =>
      messageRecipients(store, messaging, store.get(fromId)!, address);

    expect(reached(1, 'writer')).toEqual([3]);
    expect(reached(2, 'writer')).toEqual([3]);
    expect(reached(2, 'team-lead')).toEqual([1]);
    expect(reached(2, '*').sort()).toEqual([1, 3]);
    expect(reached(1, '*').sort()).toEqual([2, 3]);
    // The lead has no lead of its own; an unknown name reaches no one.
    expect(reached(1, 'team-lead')).toEqual([]);
    expect(reached(1, 'editor')).toEqual([]);
  });

  it('a message that reached no agent of the office shows nothing', () => {
    agent(1, 'session-a');
    agent(2, 'session-b');
    send(fakeMessaging({ elsewhere: 'session-z' }), 1, { to: 'elsewhere', message: 'hi' });
    send(fakeMessaging(), 1, { to: 'nobody', message: 'hi' });
    expect(shows).toEqual([]);
  });

  it('records the CLI cannot read reach no session: team mates are still looked for', () => {
    agent(1, 'lead-session');
    agent(2, 'mate', { leadAgentId: 1, agentName: 'researcher' });
    const broken: Messaging = {
      ...fakeMessaging(),
      sessionOf: () => {
        throw new Error('EACCES');
      },
    };
    send(broken, 1, { to: 'researcher', message: 'go' });
    expect(shows).toEqual([{ type: 'agentMessageShow', fromId: 1, toIds: [2], gist: 'go' }]);
  });

  it('only a message tool call is shown, and only from an agent of the office', () => {
    agent(1, 'session-a');
    agent(2, 'session-b');
    const messaging = fakeMessaging({ 'office-b': 'session-b' });
    showSessionMessage(store, { sessionMessaging: messaging }, 1, 'Bash', {
      to: 'office-b',
      message: 'hi',
    });
    send(messaging, 99, { to: 'office-b', message: 'hi' });
    showSessionMessage(store, {}, 1, 'SendMessage', { to: 'office-b', message: 'hi' });
    showSessionMessage(store, null, 1, 'SendMessage', { to: 'office-b', message: 'hi' });
    expect(shows).toEqual([]);
  });

  // ── What is shown ────────────────────────────────────────────

  it("the gist only: the sender's summary, else the first line without the office's tag", () => {
    agent(1, 'session-a');
    agent(2, 'session-b');
    const messaging = fakeMessaging({ 'office-b': 'session-b' });

    send(messaging, 1, {
      to: 'office-b',
      message: '[From Byte, agent 1] Tests pass.\nShipping it next.',
    });
    send(messaging, 1, {
      to: 'office-b',
      message: '[From Byte, agent 1] Tests pass.\nShipping it next.',
      summary: 'Ready to ship',
    });
    expect(shows).toEqual([
      { type: 'agentMessageShow', fromId: 1, toIds: [2], gist: 'Tests pass.' },
      { type: 'agentMessageShow', fromId: 1, toIds: [2], gist: 'Ready to ship' },
    ]);
  });

  it('a long gist is cut to 80 characters, marked with an ellipsis', () => {
    agent(1, 'session-a');
    agent(2, 'session-b');
    send(fakeMessaging({ b: 'session-b' }), 1, { to: 'b', message: 'x'.repeat(700) });
    send(fakeMessaging({ b: 'session-b' }), 1, { to: 'b', message: 'y'.repeat(80) });
    expect(String(shows[0].gist)).toHaveLength(80);
    expect(String(shows[0].gist).endsWith('…')).toBe(true);
    // Exactly at the limit: left whole.
    expect(shows[1].gist).toBe('y'.repeat(80));
  });

  it('gistOf: the first line, trimmed', () => {
    expect(gistOf('  Tests pass.  \nShipping it next.')).toBe('Tests pass.');
  });

  it('broadcastMessageShow: no recipients, no show', () => {
    broadcastMessageShow(store, { fromId: 1, toIds: [], gist: 'g' });
    broadcastMessageShow(store, { fromId: 1, toIds: [2], gist: 'Pressed enter' });
    expect(shows).toEqual([
      { type: 'agentMessageShow', fromId: 1, toIds: [2], gist: 'Pressed enter' },
    ]);
  });

  // ── Read off a transcript ────────────────────────────────────

  it("the transcript parser shows a SendMessage call as it reads it off the sender's transcript", () => {
    setHookProvider({
      ...claudeProvider,
      sessionMessaging: fakeMessaging({ 'office-b': 'session-b' }),
    });
    try {
      agent(1, 'session-a');
      agent(2, 'session-b');
      const line = (name: string, input: Record<string, unknown>) =>
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'tool_use', id: `toolu_${name}`, name, input }] },
        });
      const timers = new Map<number, ReturnType<typeof setTimeout>>();
      processTranscriptLine(1, line('Read', { file_path: '/x' }), store, timers, timers);
      processTranscriptLine(
        1,
        line('SendMessage', { to: 'office-b', message: 'Review please', summary: 'Review' }),
        store,
        timers,
        timers,
      );
      expect(shows).toEqual([{ type: 'agentMessageShow', fromId: 1, toIds: [2], gist: 'Review' }]);
      for (const t of timers.values()) clearTimeout(t);
    } finally {
      setHookProvider(claudeProvider);
    }
  });
});
