/**
 * What an agent label shows: the ONE rule, for the office's labels
 * (ToolOverlay) and anything else that draws one (the Settings preview).
 * Given the agent label setting, an agent's facts and how the user is looking
 * at its character, it says which form of the label is drawn and its parts,
 * in drawing order — or nothing. Pure: no office state, no DOM, so a label
 * can be drawn from sample facts too, and the rule is Node-tested.
 *
 * The label component (components/AgentLabel.tsx) draws what this returns.
 */

import type { AgentLabelSetting, AgentLabelStatus } from '../../../core/src/agentLabelSetting.js';

/** A label's parts, in drawing order: the status dot left of the text; then,
 *  stacked, the team role, the activity label, and the origin line
 *  (`<Directory> · <name> · <branch>`); the context gauge under the box. */
export type AgentLabelPart =
  'dot' | 'teamRole' | 'activity' | 'directory' | 'name' | 'branch' | 'gauge';

const PART_ORDER: readonly AgentLabelPart[] = [
  'dot',
  'teamRole',
  'activity',
  'directory',
  'name',
  'branch',
  'gauge',
];

/** What is known of the agent a label is for, as plain values. */
export interface AgentLabelFacts {
  /** The glossary's status; an agent that has not taken a turn yet is Done. */
  status: AgentLabelStatus;
  isSubagent: boolean;
  /** The activity label's text ("Reading foo.ts", "Idle", a sub-agent's task title). */
  activity: string;
  /** The status dot's colour, or none (an agent at rest between tools has none). */
  dot: 'active' | 'attention' | null;
  /** Its team role, LEAD or a teammate's name; none outside a team. */
  teamRole: { text: string; lead: boolean } | null;
  directory: string | null;
  /** The name the label shows on its origin line: its Nickname. */
  name: string | null;
  /** Its worktree's branch, when it works in one. */
  branch: string | null;
  /** Its context gauge, once the server reported one (sub-agents never have one). */
  gauge: { tokens: number; maxTokens: number } | null;
  /** Its finished turn's checkmark bubble is showing (the first moments of Done). */
  checkmarkShowing: boolean;
}

/** How the user is looking at the character, and where. */
export interface AgentLabelLook {
  hovered: boolean;
  selected: boolean;
  /** One of its sub-agents is hovered: its label gives way to the sub's. */
  subagentHovered: boolean;
  /** The layout editor is open: no resting labels over what is being edited. */
  editing: boolean;
}

/**
 * The label to draw. `resting`: the short form, faint; `hovered`: the full
 * form, on a hovered or selected character. No `parts` = the label gives way
 * (a sub-agent at rest, a lead whose sub-agent is hovered, a resting label
 * while the Done checkmark shows over the head): an empty marker
 * where it would stand, nothing visible. `close`: its close button (a selected
 * agent's, never a sub-agent's).
 */
export interface AgentLabelView {
  form: 'resting' | 'hovered';
  parts: AgentLabelPart[];
  close: boolean;
}

/** What `facts`' label shows under `setting`, looked at as `look`; null = no label. */
export function agentLabelView(
  setting: AgentLabelSetting,
  facts: AgentLabelFacts,
  look: AgentLabelLook,
): AgentLabelView | null {
  const lookedAt = look.hovered || look.selected;
  const form = lookedAt ? 'hovered' : 'resting';
  if (!lookedAt && (look.editing || !setting.resting.statuses.includes(facts.status))) return null;
  // A sub-agent's label only while it is looked at (its lead's already names
  // the subtask); a hovered sub-agent's lead steps aside so it isn't covered;
  // a resting label leaves the Done checkmark alone until it fades.
  if (look.subagentHovered || (!lookedAt && (facts.isSubagent || facts.checkmarkShowing))) {
    return { form, parts: [], close: false };
  }
  return {
    form,
    parts: PART_ORDER.filter((part) => hasPart(facts, part)),
    close: look.selected && !facts.isSubagent,
  };
}

/** Whether the agent has something to show in `part` (a part it lacks leaves no gap). */
function hasPart(facts: AgentLabelFacts, part: AgentLabelPart): boolean {
  switch (part) {
    case 'dot':
      return facts.dot !== null;
    case 'teamRole':
      return facts.teamRole !== null;
    case 'activity':
      return true;
    case 'directory':
      return !!facts.directory;
    case 'name':
      return !!facts.name;
    case 'branch':
      return !!facts.branch;
    case 'gauge':
      return facts.gauge !== null && !facts.isSubagent;
  }
}
