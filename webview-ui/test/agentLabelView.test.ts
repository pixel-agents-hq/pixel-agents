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
  agentLabelHasBox,
  type AgentLabelLook,
  agentLabelName,
  agentLabelsRest,
  agentLabelView,
  speechBubbleKind,
  speechBubbleShown,
  waitsForInput,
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
  nickname: 'Ada',
  characterName: 'Byte',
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
  nickname: null,
  characterName: null,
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
  ...DEFAULT_AGENT_LABEL,
  resting: { ...DEFAULT_AGENT_LABEL.resting, statuses },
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
    expect(view).toEqual(
      shown
        ? { form: 'resting', parts: EVERY_PART, close: false, size: 'normal', opacity: 0.75 }
        : null,
    );
  });

  it('gives way to the Done checkmark while it shows, at rest only', () => {
    const justDone = {
      ...FULL,
      status: 'done' as const,
      dot: 'attention' as const,
      checkmarkShowing: true,
    };
    const setting = restingIn(...ALL_STATUSES);
    expect(agentLabelView(setting, justDone, AT_REST)).toMatchObject({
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
      size: 'normal',
      opacity: 1,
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
      ).toMatchObject({ form: look.selected ? 'hovered' : 'resting', parts: [], close: false });
    }
  });
});

describe('agentLabelView: sub-agents', () => {
  it('shows nothing at rest, whatever the setting', () => {
    expect(agentLabelView(DEFAULT_AGENT_LABEL, SUB, AT_REST)).toBeNull();
    // Where its status rests, it gives way: a marker with nothing in it.
    expect(agentLabelView(restingIn(...ALL_STATUSES), SUB, AT_REST)).toMatchObject({
      form: 'resting',
      parts: [],
      close: false,
    });
  });

  it('shows its label while hovered or selected, never a gauge or a close button', () => {
    const withGauge = { ...SUB, gauge: { tokens: 1, maxTokens: 2 } };
    for (const look of [HOVERED, SELECTED]) {
      expect(agentLabelView(DEFAULT_AGENT_LABEL, withGauge, look)).toMatchObject({
        form: 'hovered',
        parts: ['activity', 'branch'],
        close: false,
      });
    }
  });
});

describe('parseAgentLabelSetting', () => {
  it('reads a setting saved before the parts, size and opacity existed with their defaults', () => {
    expect(parseAgentLabelSetting({ resting: { statuses: ['done', 'active', 'done'] } })).toEqual(
      restingIn('active', 'done'),
    );
  });

  it('reads a setting canonically: each status and part once, in the listed order', () => {
    expect(
      parseAgentLabelSetting({
        resting: { statuses: ['done'], parts: ['gauge', 'dot', 'gauge'] },
        hovered: { parts: ['name', 'activity'] },
        size: 'large',
        restingOpacity: 50,
      }),
    ).toEqual({
      resting: { statuses: ['done'], parts: ['dot', 'gauge'] },
      hovered: { parts: ['name', 'activity'] },
      size: 'large',
      restingOpacity: 50,
      permissionBubble: true,
    });
  });

  it('reads the permission bubble switch: on when absent, off when saved off', () => {
    expect(parseAgentLabelSetting({ resting: { statuses: [] } })?.permissionBubble).toBe(true);
    const off = { ...DEFAULT_AGENT_LABEL, permissionBubble: false };
    expect(parseAgentLabelSetting(off)).toEqual(off);
    expect(parseAgentLabelSetting(JSON.parse(JSON.stringify(off)))).toEqual(off);
  });

  it.each([
    [
      'a permission bubble that is not a boolean',
      { resting: { statuses: [] }, permissionBubble: 'off' },
    ],
    ['an unknown status', { resting: { statuses: ['sleeping'] } }],
    ['an unknown part', { resting: { statuses: [], parts: ['avatar'] } }],
    ['an unknown hovered part', { resting: { statuses: [] }, hovered: { parts: ['x'] } }],
    ['hovered not an object', { resting: { statuses: [] }, hovered: ['name'] }],
    ['an unknown size', { resting: { statuses: [] }, size: 'huge' }],
    ['an opacity off the steps', { resting: { statuses: [] }, restingOpacity: 60 }],
    ['no statuses', { resting: { parts: ['dot'] } }],
    ['statuses not a list', { resting: { statuses: 'active' } }],
    ['no resting form', {}],
    ['null', null],
    ['the old flag', true],
  ])('refuses %s', (_, raw) => {
    expect(parseAgentLabelSetting(raw)).toBeNull();
  });
});

describe('agentLabelView: the parts chosen per form', () => {
  const setting: AgentLabelSetting = {
    ...restingIn(...ALL_STATUSES),
    resting: { statuses: [...ALL_STATUSES], parts: ['dot', 'activity'] },
    hovered: { parts: ['activity', 'name', 'branch', 'gauge'] },
  };

  it('draws only the resting parts at rest, in drawing order', () => {
    expect(agentLabelView(setting, FULL, AT_REST)?.parts).toEqual(['dot', 'activity']);
  });

  it('draws only the hovered parts when looked at, in drawing order', () => {
    for (const look of [HOVERED, SELECTED]) {
      expect(agentLabelView(setting, FULL, look)?.parts).toEqual([
        'activity',
        'name',
        'branch',
        'gauge',
      ]);
    }
  });

  it('leaves out a chosen part the agent lacks', () => {
    // No worktree, no team, no Directory, no gauge reported yet.
    const lacking = { ...FULL, branch: null, teamRole: null, directory: null, gauge: null };
    expect(agentLabelView(DEFAULT_AGENT_LABEL, lacking, HOVERED)?.parts).toEqual([
      'dot',
      'activity',
      'name',
    ]);
  });

  it('shows no resting label when no part is chosen, or none the agent has', () => {
    const none = { ...setting, resting: { statuses: [...ALL_STATUSES], parts: [] } };
    expect(agentLabelView(none, FULL, AT_REST)).toBeNull();
    const branchOnly = {
      ...setting,
      resting: { statuses: [...ALL_STATUSES], parts: ['branch' as const] },
    };
    expect(agentLabelView(branchOnly, { ...FULL, branch: null }, AT_REST)).toBeNull();
    // Looked at, the hovered form still shows.
    expect(agentLabelView(none, FULL, HOVERED)?.parts).toEqual([
      'activity',
      'name',
      'branch',
      'gauge',
    ]);
  });

  it("keeps a selected label's close button with no hovered part chosen", () => {
    const bare = { ...setting, hovered: { parts: [] } };
    expect(agentLabelView(bare, FULL, SELECTED)).toMatchObject({ parts: [], close: true });
  });
});

describe('agentLabelHasBox: what is inside the box, and what hangs under it', () => {
  const only = (...parts: AgentLabelSetting['hovered']['parts']): AgentLabelSetting => ({
    ...restingIn(...ALL_STATUSES),
    resting: { statuses: [...ALL_STATUSES], parts },
    hovered: { parts },
  });
  const boxOf = (setting: AgentLabelSetting, facts: AgentLabelFacts, look: AgentLabelLook) => {
    const view = agentLabelView(setting, facts, look);
    return view && agentLabelHasBox(view);
  };

  it.each<[string, AgentLabelSetting, AgentLabelFacts, AgentLabelLook, boolean | null]>([
    // The gauge alone is the bar alone, at rest and hovered.
    ['the gauge alone, at rest', only('gauge'), FULL, AT_REST, false],
    ['the gauge alone, hovered', only('gauge'), FULL, HOVERED, false],
    // Any part that lives in the box brings it, the dot alone included.
    ['the dot alone', only('dot'), FULL, AT_REST, true],
    ['the gauge with the activity', only('activity', 'gauge'), FULL, HOVERED, true],
    ['the gauge with the branch', only('branch', 'gauge'), FULL, AT_REST, true],
    // A selected agent keeps its close button in a box, with or without a gauge.
    ['selected, no part', only(), FULL, SELECTED, true],
    ['selected, the gauge alone', only('gauge'), FULL, SELECTED, true],
    // A hovered agent with no part chosen draws nothing at all.
    ['hovered, no part', only(), FULL, HOVERED, false],
    // A sub-agent's label always has its task's title in a box.
    ["a sub-agent's, under a gauge-only setting", only('gauge'), SUB, HOVERED, true],
  ])('%s', (_, setting, facts, look, box) => {
    expect(boxOf(setting, facts, look)).toBe(box);
  });

  it('keeps the gauge in the parts of a gauge-only label', () => {
    expect(agentLabelView(only('gauge'), FULL, AT_REST)?.parts).toEqual(['gauge']);
  });
});

describe('agentLabelView: the name part', () => {
  it.each<[string, string | null, string | null, boolean]>([
    ['the Nickname', 'Ada', 'Byte', true],
    ["the character's name, with no Nickname", null, 'Byte', true],
    ['nothing, with neither (never the Directory)', null, null, false],
  ])('names the agent by %s', (_, nickname, characterName, named) => {
    const facts = { ...FULL, nickname, characterName };
    expect(agentLabelView(DEFAULT_AGENT_LABEL, facts, HOVERED)?.parts.includes('name')).toBe(named);
    expect(agentLabelName(facts)).toBe(nickname ?? characterName);
  });
});

describe('agentLabelView: size and opacity', () => {
  const setting: AgentLabelSetting = {
    ...restingIn(...ALL_STATUSES),
    size: 'large',
    restingOpacity: 50,
  };

  it('draws a resting label at the resting opacity, a looked-at one opaque', () => {
    expect(agentLabelView(setting, FULL, AT_REST)).toMatchObject({ size: 'large', opacity: 0.5 });
    expect(agentLabelView(setting, FULL, HOVERED)).toMatchObject({ size: 'large', opacity: 1 });
    expect(agentLabelView(setting, FULL, SELECTED)).toMatchObject({ size: 'large', opacity: 1 });
  });

  it("gives a sub-agent's label the size, and nothing else of the setting", () => {
    const chosen: AgentLabelSetting = {
      ...setting,
      hovered: { parts: ['name'] },
    };
    expect(agentLabelView(chosen, SUB, HOVERED)).toEqual({
      form: 'hovered',
      parts: ['activity', 'branch'],
      close: false,
      size: 'large',
      opacity: 1,
    });
    // It has no name of its own (it wears its lead's look).
    expect(
      agentLabelView(DEFAULT_AGENT_LABEL, { ...SUB, characterName: 'Byte' }, HOVERED)?.parts,
    ).toEqual(['activity', 'branch']);
  });
});

describe("waitsForInput: the glossary's Waiting for input", () => {
  it('holds while the agent is idle on a question, never once a new turn starts', () => {
    expect(waitsForInput({ isActive: false, waitingAwaitingInput: true })).toBe(true);
    expect(waitsForInput({ isActive: true, waitingAwaitingInput: true })).toBe(false);
    expect(waitsForInput({ isActive: false, waitingAwaitingInput: false })).toBe(false);
    expect(waitsForInput({ isActive: false })).toBe(false);
  });
});

describe('speechBubbleKind: the speech bubble over a character', () => {
  const none = { bubbleType: null, waitingForInput: false } as const;

  it('is the "…" for a permission request, whatever else holds', () => {
    expect(speechBubbleKind({ ...none, bubbleType: 'permission' })).toBe('permission');
    expect(speechBubbleKind({ bubbleType: 'permission', waitingForInput: true })).toBe(
      'permission',
    );
  });

  it('is the checkmark of a turn just done, and nothing at rest', () => {
    expect(speechBubbleKind({ ...none, bubbleType: 'waiting' })).toBe('waiting');
    expect(speechBubbleKind(none)).toBeNull();
  });

  // The idle notice follows every turn left unanswered for a minute, so a
  // "…" on it stood over every agent that had simply finished.
  it('is nothing for an agent waiting for input: no "…", and no second checkmark from the idle notice', () => {
    expect(speechBubbleKind({ ...none, waitingForInput: true })).toBeNull();
    expect(speechBubbleKind({ bubbleType: 'waiting', waitingForInput: true })).toBeNull();
  });
});

describe('speechBubbleShown: the permission bubble switch', () => {
  const off: AgentLabelSetting = { ...DEFAULT_AGENT_LABEL, permissionBubble: false };

  it('shows every speech bubble by default', () => {
    expect(speechBubbleShown(DEFAULT_AGENT_LABEL, 'permission')).toBe(true);
    expect(speechBubbleShown(DEFAULT_AGENT_LABEL, 'waiting')).toBe(true);
  });

  it('off, hides the "…" of a permission request and leaves the Done checkmark', () => {
    expect(speechBubbleShown(off, 'permission')).toBe(false);
    expect(speechBubbleShown(off, 'waiting')).toBe(true);
  });

  it('off, changes nothing about the label of an agent in a permission request', () => {
    const asking: AgentLabelFacts = {
      ...FULL,
      status: 'permissionRequest',
      activity: 'Needs approval',
      dot: 'attention',
    };
    const setting = restingIn('permissionRequest');
    for (const look of [AT_REST, HOVERED, SELECTED]) {
      expect(agentLabelView({ ...setting, permissionBubble: false }, asking, look)).toEqual(
        agentLabelView(setting, asking, look),
      );
    }
  });
});

describe('agentLabelsRest: whether resting labels show at all', () => {
  const resting = (statuses: AgentLabelStatus[], parts: AgentLabelSetting['resting']['parts']) => ({
    ...DEFAULT_AGENT_LABEL,
    resting: { statuses, parts },
  });

  it('needs a status and a part', () => {
    expect(agentLabelsRest(resting(['done'], ['name']))).toBe(true);
    expect(agentLabelsRest(resting([], ['name']))).toBe(false);
    expect(agentLabelsRest(resting(['done'], []))).toBe(false);
  });

  it('is off by default (no label at rest)', () => {
    expect(agentLabelsRest(DEFAULT_AGENT_LABEL)).toBe(false);
  });
});

describe('a sub-agent at a PC of its own', () => {
  const resting = restingIn(...ALL_STATUSES);

  it('has a resting label, where one beside its lead has none', () => {
    expect(agentLabelView(resting, SUB, AT_REST)?.parts).toEqual([]);
    expect(agentLabelView(resting, { ...SUB, ownSeat: true }, AT_REST)?.parts).toContain(
      'activity',
    );
  });
});
