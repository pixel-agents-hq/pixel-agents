import { describe, expect, it } from 'vitest';

import { AGENT_ACTIVITY_TEXT } from '../src/constants.js';
import {
  type AgentLabelFactsInput,
  agentLabelFactsOf,
  type LabelSubagent,
} from '../src/office/agentLabelFacts.js';
import { createCharacter } from '../src/office/engine/characters.js';
import type { Character, ToolActivity } from '../src/office/types.js';

/** A character as createCharacter makes it (active), patched. */
function agent(id: number, patch: Partial<Character> = {}): Character {
  return Object.assign(createCharacter(id, 0, null, null), patch);
}

function input(patch: Partial<AgentLabelFactsInput> = {}): AgentLabelFactsInput {
  return {
    id: 1,
    selected: false,
    agentTools: {},
    subagentTools: {},
    subagentCharacters: [],
    characterNameOf: () => undefined,
    ...patch,
  };
}

const tool = (status: string, done = false, permissionWait = false): ToolActivity => ({
  toolId: status,
  status,
  done,
  permissionWait,
});

describe('agentLabelFactsOf: status and activity', () => {
  it('a live tool waiting on permission asks for approval', () => {
    const facts = agentLabelFactsOf(
      agent(1, { isActive: true }),
      input({ agentTools: { 1: [tool('Bash', false, true)] } }),
    );
    expect(facts.status).toBe('permissionRequest');
    expect(facts.activity).toBe(AGENT_ACTIVITY_TEXT.needsApproval);
    expect(facts.dot).toBe('attention');
  });

  it('a permission bubble asks for approval', () => {
    const facts = agentLabelFactsOf(agent(1, { bubbleType: 'permission' }), input());
    expect(facts.status).toBe('permissionRequest');
    expect(facts.activity).toBe(AGENT_ACTIVITY_TEXT.needsApproval);
  });

  it('an active agent shows its newest live tool, then its last one mid-turn', () => {
    const live = agentLabelFactsOf(
      agent(1, { isActive: true }),
      input({ agentTools: { 1: [tool('Reading a.ts', true), tool('Editing b.ts')] } }),
    );
    expect(live.status).toBe('active');
    expect(live.activity).toBe('Editing b.ts');
    expect(live.dot).toBe('active');

    const between = agentLabelFactsOf(
      agent(1, { isActive: true }),
      input({ agentTools: { 1: [tool('Reading a.ts', true)] } }),
    );
    expect(between.activity).toBe('Reading a.ts');
    expect(between.dot).toBeNull();
  });

  it('waiting for input says so, with the attention dot and no checkmark', () => {
    const facts = agentLabelFactsOf(
      agent(1, { isActive: false, bubbleType: 'waiting', waitingAwaitingInput: true }),
      input(),
    );
    expect(facts.status).toBe('waitingForInput');
    expect(facts.activity).toBe(AGENT_ACTIVITY_TEXT.waitingForInput);
    expect(facts.dot).toBe('attention');
    expect(facts.checkmarkShowing).toBe(false);
  });

  it('waiting for input keeps saying so after its bubble has faded', () => {
    const facts = agentLabelFactsOf(
      agent(1, { isActive: false, bubbleType: null, waitingAwaitingInput: true }),
      input(),
    );
    expect(facts.status).toBe('waitingForInput');
    expect(facts.activity).toBe(AGENT_ACTIVITY_TEXT.waitingForInput);
  });

  it('a finished turn is done: idle text under the checkmark', () => {
    const facts = agentLabelFactsOf(
      agent(1, { isActive: false, bubbleType: 'waiting', waitingAwaitingInput: false }),
      input(),
    );
    expect(facts.status).toBe('done');
    expect(facts.activity).toBe(AGENT_ACTIVITY_TEXT.idle);
    expect(facts.checkmarkShowing).toBe(true);
  });

  it('an agent that never took a turn is done and idle', () => {
    const facts = agentLabelFactsOf(agent(1, { isActive: false }), input());
    expect(facts.status).toBe('done');
    expect(facts.activity).toBe(AGENT_ACTIVITY_TEXT.idle);
    expect(facts.dot).toBeNull();
  });
});

describe('agentLabelFactsOf: sub-agents', () => {
  const sub: LabelSubagent = { id: -1, parentAgentId: 1, parentToolId: 't1', label: 'Review' };
  const rows = { 1: { t1: [tool('Grep', true), tool('Reading c.ts')] } };

  it('shows the subtask title until selected, then its live row', () => {
    const ch = agent(-1, { isSubagent: true });
    const hovered = agentLabelFactsOf(
      ch,
      input({ id: -1, subagentCharacters: [sub], subagentTools: rows }),
    );
    expect(hovered.isSubagent).toBe(true);
    expect(hovered.activity).toBe('Review');

    const selected = agentLabelFactsOf(
      ch,
      input({ id: -1, selected: true, subagentCharacters: [sub], subagentTools: rows }),
    );
    expect(selected.activity).toBe('Reading c.ts');
  });

  it('a sub-agent asking permission needs approval', () => {
    const facts = agentLabelFactsOf(
      agent(-1, { isSubagent: true, bubbleType: 'permission' }),
      input({ id: -1, subagentCharacters: [sub] }),
    );
    expect(facts.activity).toBe(AGENT_ACTIVITY_TEXT.needsApproval);
    expect(facts.status).toBe('permissionRequest');
    expect(facts.dot).toBe('attention');
  });
});

describe('agentLabelFactsOf: the gauge', () => {
  it('only once the context is reported', () => {
    const unreported = agentLabelFactsOf(agent(1, { contextTokens: 10 }), input());
    expect(unreported.gauge).toBeNull();

    const reported = agentLabelFactsOf(
      agent(1, { contextReported: true, contextTokens: 10, maxContextTokens: 100 }),
      input(),
    );
    expect(reported.gauge).toEqual({ tokens: 10, maxTokens: 100 });
  });

  it('never for a sub-agent', () => {
    const facts = agentLabelFactsOf(
      agent(-1, { isSubagent: true, contextReported: true, contextTokens: 10 }),
      input({ id: -1 }),
    );
    expect(facts.gauge).toBeNull();
  });
});
