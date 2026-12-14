import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutoResume } from '../src/autoResume.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import type { AgentTerminals } from '../src/terminal/agentTerminals.js';

/** An assistant record the CLI wrote itself for an API error, as Claude writes one. */
function apiError(text: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'assistant',
    isSidechain: false,
    isApiErrorMessage: true,
    message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text }] },
    ...extra,
  };
}
const STREAM_CUT = apiError(
  'API Error: Connection lost mid-response. The response above may be incomplete.',
  { apiError: 'connection_failed', error: 'server_error', truncatedAfterOutput: true },
);
const RATE_LIMIT = apiError("You've hit your Fable limit · resets 8am (Europe/Berlin)", {
  error: 'rate_limit',
});
const LOGIN = apiError('Login expired · Please run /login', { error: 'authentication_failed' });
const BAD_REQUEST = apiError('API Error: 400 {"type":"error"}', { error: 'invalid_request' });
const TURN_END = { type: 'system', subtype: 'turn_duration', durationMs: 1000 };
const USER = { type: 'user', message: { role: 'user', content: 'continue' } };
const TOOL_RESULT = {
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
};
const ASSISTANT = {
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'text', text: 'Going on.' }] },
};

const DELAY = 30_000;

describe('claudeProvider.isStreamCut', () => {
  it('is the "Connection lost mid-response" API error alone', () => {
    expect(claudeProvider.isStreamCut?.(STREAM_CUT)).toBe(true);
    for (const record of [RATE_LIMIT, LOGIN, BAD_REQUEST, ASSISTANT, USER, TURN_END, null, 'x']) {
      expect(claudeProvider.isStreamCut?.(record)).toBe(false);
    }
    // The words in an agent's own reply are not the CLI's error.
    expect(
      claudeProvider.isStreamCut?.({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'API Error: Connection lost mid-response' }] },
      }),
    ).toBe(false);
  });
});

describe('AutoResume', () => {
  let written: string[];
  let hasTerminal: boolean;
  let agentHere: boolean;
  let resume: AutoResume;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    written = [];
    hasTerminal = true;
    agentHere = true;
    const terminals: AgentTerminals = {
      has: () => hasTerminal,
      screen: async () => null,
      write: (_id, bytes) => written.push(bytes),
    };
    resume = new AutoResume({
      store: { get: () => (agentHere ? ({} as never) : undefined) },
      provider: claudeProvider,
      terminals,
      delayMs: DELAY,
      maxInARow: 3,
      submitDelayMs: 10,
    });
  });

  afterEach(() => {
    resume.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** What was typed, as text (Claude types with bracketed paste on). */
  const typed = () => written.join('');
  const continues = () => typed().split('continue').length - 1;

  it('types "continue" then Enter once the agent has been quiet a while after a broken response', async () => {
    resume.record(1, STREAM_CUT);
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(written).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(typed()).toBe('\x1b[200~continue\x1b[201~\r');
  });

  it('waits out the records the CLI writes after the error (its own turn end among them)', async () => {
    resume.record(1, STREAM_CUT);
    resume.record(1, TURN_END);
    resume.record(1, { type: 'system', subtype: 'away_summary' });
    resume.record(1, { type: 'last-prompt' });
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    expect(continues()).toBe(1);
  });

  it('does nothing when the conversation goes on before the wait is over', async () => {
    resume.record(1, STREAM_CUT);
    await vi.advanceTimersByTimeAsync(DELAY / 2);
    resume.record(1, USER);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(written).toEqual([]);
  });

  it('never answers any other error', async () => {
    for (const record of [RATE_LIMIT, LOGIN, BAD_REQUEST]) resume.record(1, record);
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(written).toEqual([]);
  });

  it('stops after three in a row, until a turn ends normally', async () => {
    for (let i = 0; i < 4; i++) {
      resume.record(1, STREAM_CUT);
      resume.record(1, TURN_END); // the cut turn's own end: not a normal one
      await vi.advanceTimersByTimeAsync(DELAY + 100);
      resume.record(1, USER); // our "continue" lands
    }
    expect(continues()).toBe(3);

    // A turn that completes normally starts the count again.
    resume.record(1, ASSISTANT);
    resume.record(1, TURN_END);
    resume.record(1, STREAM_CUT);
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    expect(continues()).toBe(4);
  });

  it('starts the count again once a tool finishes after a resume', async () => {
    // A long run whose turn never ends: each cut comes after real work.
    for (let i = 0; i < 5; i++) {
      resume.record(1, STREAM_CUT);
      await vi.advanceTimersByTimeAsync(DELAY + 100);
      resume.record(1, USER);
      resume.record(1, ASSISTANT);
      resume.record(1, TOOL_RESULT);
    }
    expect(continues()).toBe(5);
  });

  it('counts each agent alone', async () => {
    for (let i = 0; i < 3; i++) {
      resume.record(1, STREAM_CUT);
      await vi.advanceTimersByTimeAsync(DELAY + 100);
      resume.record(1, USER);
    }
    resume.record(2, STREAM_CUT);
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    expect(continues()).toBe(4);
  });

  it('leaves alone agents with no terminal of this office, gone ones, and sub-agents', async () => {
    hasTerminal = false;
    resume.record(1, STREAM_CUT);
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    hasTerminal = true;
    agentHere = false;
    resume.record(1, STREAM_CUT);
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    agentHere = true;
    resume.record(1, { ...STREAM_CUT, isSidechain: true });
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    resume.record(2, STREAM_CUT);
    resume.forget(2);
    await vi.advanceTimersByTimeAsync(DELAY + 100);
    expect(written).toEqual([]);
  });
});
