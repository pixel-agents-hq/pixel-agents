import { describe, expect, it } from 'vitest';

import {
  agentLabelFromAlwaysShowLabels,
  type AgentLabelSetting,
  type AgentLabelStatus,
  DEFAULT_AGENT_LABEL,
  parseAgentLabelSetting,
} from '../../core/src/agentLabelSetting.js';
import {
  type AgentLabelFacts,
  type AgentLabelLook,
  agentLabelView,
} from '../src/office/agentLabelView.js';

const ALL_STATUSES: AgentLabelStatus[] = ['active', 'permissionRequest', 'waitingForInput', 'done'];

/** An agent with every part to show. */
const FULL: AgentLabelFacts = {
  status: 'active',
  isSubagent: false,
  activity: 'Reading foo.ts',
  dot: 'active',
  teamRole: { text: 'LEAD', lead: true },
  directory: 'web',
  name: 'Ada',
  branch: 'feat/x',
  gauge: { tokens: 50_000, maxTokens: 200_000 },
  checkmarkShowing: false,
};

/** An agent with nothing beside its activity. */
const BARE: AgentLabelFacts = {
  ...FULL,
  dot: null,
  teamRole: null,
  directory: null,
  name: null,
  branch: null,
  gauge: null,
};

const SUB: AgentLabelFacts = {
  ...BARE,
  isSubagent: true,
  activity: 'Subtask: review',
  branch: 'feat/x',
};

const AT_REST: AgentLabelLook = {
  hovered: false,
  selected: false,
  subagentHovered: false,
  editing: false,
};
const HOVERED: AgentLabelLook = { ...AT_REST, hovered: true };
const SELECTED: AgentLabelLook = { ...AT_REST, selected: true };

const restingIn = (...statuses: AgentLabelStatus[]): AgentLabelSetting => ({
  resting: { statuses },
});

const EVERY_PART = ['dot', 'teamRole', 'activity', 'directory', 'name', 'branch', 'gauge'];

describe('agentLabelView: the resting label, by status', () => {
  const migratedOn = agentLabelFromAlwaysShowLabels(true);
  const migratedOff = agentLabelFromAlwaysShowLabels(false);

  it.each<[string, AgentLabelSetting, AgentLabelStatus, boolean]>([
    // Always Show Labels on, migrated: every status, as the flag drew them.
    ['migrated on', migratedOn, 'active', true],
    ['migrated on', migratedOn, 'permissionRequest', true],
    ['migrated on', migratedOn, 'waitingForInput', true],
    ['migrated on', migratedOn, 'done', true],
    // Always Show Labels off, migrated (and the default): none.
    ['migrated off', migratedOff, 'active', false],
    ['migrated off', migratedOff, 'permissionRequest', false],
    ['migrated off', migratedOff, 'waitingForInput', false],
    ['migrated off', migratedOff, 'done', false],
    ['the default', DEFAULT_AGENT_LABEL, 'active', false],
    // One status alone shows in that status only.
    ['Done alone', restingIn('done'), 'done', true],
    ['Done alone', restingIn('done'), 'active', false],
    ['Permission request alone', restingIn('permissionRequest'), 'permissionRequest', true],
    ['Permission request alone', restingIn('permissionRequest'), 'waitingForInput', false],
    ['every status', restingIn(...ALL_STATUSES), 'done', true],
  ])('%s, %s: resting label shown = %s', (_, setting, status, shown) => {
    const view = agentLabelView(setting, { ...FULL, status }, AT_REST);
    expect(view).toEqual(shown ? { form: 'resting', parts: EVERY_PART, close: false } : null);
  });

  it('gives way to the Done checkmark while it shows, at rest only', () => {
    const justDone = {
      ...FULL,
      status: 'done' as const,
      dot: 'attention' as const,
      checkmarkShowing: true,
    };
    const setting = restingIn(...ALL_STATUSES);
    expect(agentLabelView(setting, justDone, AT_REST)).toEqual({
      form: 'resting',
      parts: [],
      close: false,
    });
    expect(agentLabelView(setting, justDone, HOVERED)?.parts).toEqual(EVERY_PART);
    // Done off: no label at all, only the checkmark.
    expect(agentLabelView(restingIn('active'), justDone, AT_REST)).toBeNull();
    // Once it fades, the resting label is back.
    expect(
      agentLabelView(setting, { ...justDone, checkmarkShowing: false }, AT_REST)?.parts,
    ).toEqual(EVERY_PART);
  });

  it('hides resting labels in the layout editor', () => {
    expect(
      agentLabelView(restingIn(...ALL_STATUSES), FULL, { ...AT_REST, editing: true }),
    ).toBeNull();
  });
});

describe('agentLabelView: hovered or selected', () => {
  it.each(ALL_STATUSES)('shows the full form in %s, whatever the setting', (status) => {
    expect(agentLabelView(DEFAULT_AGENT_LABEL, { ...FULL, status }, HOVERED)).toEqual({
      form: 'hovered',
      parts: EVERY_PART,
      close: false,
    });
  });

  it('gives a selected agent its close button, in the layout editor too', () => {
    expect(agentLabelView(DEFAULT_AGENT_LABEL, FULL, SELECTED)).toMatchObject({
      form: 'hovered',
      close: true,
    });
    expect(agentLabelView(DEFAULT_AGENT_LABEL, FULL, { ...SELECTED, editing: true })).toMatchObject(
      { form: 'hovered', close: true },
    );
  });

  it('leaves out the parts an agent does not have', () => {
    expect(agentLabelView(DEFAULT_AGENT_LABEL, BARE, HOVERED)?.parts).toEqual(['activity']);
    expect(
      agentLabelView(DEFAULT_AGENT_LABEL, { ...BARE, directory: 'web', branch: 'b' }, HOVERED)
        ?.parts,
    ).toEqual(['activity', 'directory', 'branch']);
  });

  it("steps a lead's label aside while one of its sub-agents is hovered", () => {
    for (const look of [AT_REST, SELECTED]) {
      expect(
        agentLabelView(restingIn(...ALL_STATUSES), FULL, { ...look, subagentHovered: true }),
      ).toEqual({ form: look.selected ? 'hovered' : 'resting', parts: [], close: false });
    }
  });
});

describe('agentLabelView: sub-agents', () => {
  it('shows nothing at rest, whatever the setting', () => {
    expect(agentLabelView(DEFAULT_AGENT_LABEL, SUB, AT_REST)).toBeNull();
    // Where its status rests, it gives way: a marker with nothing in it.
    expect(agentLabelView(restingIn(...ALL_STATUSES), SUB, AT_REST)).toEqual({
      form: 'resting',
      parts: [],
      close: false,
    });
  });

  it('shows its label while hovered or selected, never a gauge or a close button', () => {
    const withGauge = { ...SUB, gauge: { tokens: 1, maxTokens: 2 } };
    for (const look of [HOVERED, SELECTED]) {
      expect(agentLabelView(DEFAULT_AGENT_LABEL, withGauge, look)).toEqual({
        form: 'hovered',
        parts: ['activity', 'branch'],
        close: false,
      });
    }
  });
});

describe('parseAgentLabelSetting', () => {
  it('reads a setting canonically: each status once, in the listed order', () => {
    expect(parseAgentLabelSetting({ resting: { statuses: ['done', 'active', 'done'] } })).toEqual(
      restingIn('active', 'done'),
    );
  });

  it.each([
    ['an unknown status', { resting: { statuses: ['sleeping'] } }],
    ['statuses not a list', { resting: { statuses: 'active' } }],
    ['no resting form', {}],
    ['null', null],
    ['the old flag', true],
  ])('refuses %s', (_, raw) => {
    expect(parseAgentLabelSetting(raw)).toBeNull();
  });
});
