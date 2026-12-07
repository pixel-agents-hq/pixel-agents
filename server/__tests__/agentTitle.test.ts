import { describe, expect, it } from 'vitest';

import type { HookProvider } from '../../core/src/provider.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { pollAgentTitle, refreshAgentTitle } from '../src/agentTitle.js';
import { AGENT_TITLE_REFRESH_INTERVAL_MS } from '../src/constants.js';
import type { AgentState } from '../src/types.js';

/** A store holding agent 1, its broadcasts, and a provider whose title for
 *  every transcript is `titles.current` (`reads` counts the lookups). */
function setup(overrides: Partial<AgentState> = {}) {
  const store = new AgentStateStore();
  store.set(1, { id: 1, jsonlFile: '/test/session.jsonl', ...overrides } as AgentState);
  const sent: Array<Record<string, unknown>> = [];
  store.on('broadcast', (message) => sent.push(message));
  const titles = { current: undefined as string | undefined, reads: 0 };
  const provider = {
    conversationTitle: () => {
      titles.reads++;
      return titles.current;
    },
  } as unknown as HookProvider;
  return { store, sent, titles, provider };
}

describe('refreshAgentTitle', () => {
  it('broadcasts a title once, and again only when it changes', () => {
    const { store, sent, titles, provider } = setup();
    titles.current = 'Fix the login page';
    refreshAgentTitle(1, store, provider);
    refreshAgentTitle(1, store, provider);
    expect(sent).toEqual([{ type: 'agentTitle', id: 1, title: 'Fix the login page' }]);

    titles.current = 'Renamed';
    refreshAgentTitle(1, store, provider);
    expect(sent[1]).toEqual({ type: 'agentTitle', id: 1, title: 'Renamed' });
  });

  it('says nothing for a session that has no title yet', () => {
    const { store, sent, provider } = setup();
    refreshAgentTitle(1, store, provider);
    expect(sent).toEqual([]);
  });

  it('broadcasts an absent title when the title goes away (/clear)', () => {
    const { store, sent, titles, provider } = setup({ sessionTitle: 'Old session' });
    titles.current = undefined;
    refreshAgentTitle(1, store, provider);
    expect(sent).toEqual([{ type: 'agentTitle', id: 1, title: undefined }]);
    expect(store.get(1)!.sessionTitle).toBeUndefined();
  });

  it.each([{ leadAgentId: 7 }, { agentName: 'researcher' }])(
    'never reads a title for a Teammate (%o)',
    (teammate) => {
      const { store, sent, titles, provider } = setup(teammate);
      titles.current = 'The spawn prompt';
      refreshAgentTitle(1, store, provider);
      expect(titles.reads).toBe(0);
      expect(sent).toEqual([]);
    },
  );

  it('reads a title for a lead', () => {
    const { store, sent, titles, provider } = setup({ agentName: 'team-lead', isTeamLead: true });
    titles.current = 'Plan the release';
    refreshAgentTitle(1, store, provider);
    expect(sent).toEqual([{ type: 'agentTitle', id: 1, title: 'Plan the release' }]);
  });
});

describe('pollAgentTitle', () => {
  it('reads nothing while the transcript does not grow', () => {
    const { store, titles, provider } = setup();
    pollAgentTitle(1, store, provider, 100_000);
    expect(titles.reads).toBe(0);
  });

  it('reads a grown transcript at most once per interval, and catches up after it', () => {
    const { store, sent, titles, provider } = setup();
    const start = 100_000;
    refreshAgentTitle(1, store, provider, start);
    expect(titles.reads).toBe(1);

    titles.current = 'Written mid-turn';
    store.get(1)!.titleStale = true;
    pollAgentTitle(1, store, provider, start + 500);
    pollAgentTitle(1, store, provider, start + 1000);
    expect(titles.reads).toBe(1);

    // The transcript stopped growing, the stale title is still read.
    pollAgentTitle(1, store, provider, start + AGENT_TITLE_REFRESH_INTERVAL_MS);
    expect(titles.reads).toBe(2);
    expect(sent).toEqual([{ type: 'agentTitle', id: 1, title: 'Written mid-turn' }]);

    pollAgentTitle(1, store, provider, start + 10 * AGENT_TITLE_REFRESH_INTERVAL_MS);
    expect(titles.reads).toBe(2);
  });
});
