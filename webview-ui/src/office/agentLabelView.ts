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

import { agentLabelOf } from '../../../core/src/agentLabel.js';
import type {
  AgentLabelPart,
  AgentLabelSetting,
  AgentLabelSize,
  AgentLabelStatus,
} from '../../../core/src/agentLabelSetting.js';

export type { AgentLabelPart, AgentLabelSize };

/** A label's parts in drawing order: the status dot left of the text; then,
 *  stacked, the team role, the activity label, and the origin line
 *  (`<Directory> · <name> · <branch>`); the context gauge under the box. */
const PART_ORDER: readonly AgentLabelPart[] = [
  'dot',
  'teamRole',
  'activity',
  'directory',
  'name',
  'branch',
  'gauge',
];

/** A sub-agent's label keeps the parts it always had, whatever the setting:
 *  its task's title, with its permission dot and its lead's Directory and
 *  branch. It has no name of its own (it wears its lead's look) and no gauge. */
const SUBAGENT_PARTS: readonly AgentLabelPart[] = [
  'dot',
  'teamRole',
  'activity',
  'directory',
  'branch',
];

/** The parts drawn inside the label's box; the rest (the context gauge)
 *  hangs under it, so a label of the gauge alone is the bar alone. */
const BOX_PARTS: ReadonlySet<AgentLabelPart> = new Set(
  PART_ORDER.filter((part) => part !== 'gauge'),
);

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
  /** Its Nickname, and the name of the character it wears: the name part
   *  is the first of them (`agentLabelName`), as on its card. */
  nickname: string | null;
  characterName: string | null;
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
 * agent's, never a sub-agent's). `size`: the setting's, for every label;
 * `opacity`: 0–1, the setting's resting opacity at rest, 1 when looked at.
 */
export interface AgentLabelView {
  form: 'resting' | 'hovered';
  parts: AgentLabelPart[];
  close: boolean;
  size: AgentLabelSize;
  opacity: number;
}

/** The name part's text: core's agentLabelOf (the Nickname, else the
 *  character's name, as the agent card names it) without its Directory
 *  fallback, the Directory being a part of its own. */
export function agentLabelName(facts: AgentLabelFacts): string | null {
  return agentLabelOf({ nickname: facts.nickname, characterName: facts.characterName });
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
  const drawn = {
    form,
    size: setting.size,
    opacity: lookedAt ? 1 : setting.restingOpacity / 100,
  } as const;
  // A sub-agent's label only while it is looked at (its lead's already names
  // the subtask); a hovered sub-agent's lead steps aside so it isn't covered;
  // a resting label leaves the Done checkmark alone until it fades.
  if (look.subagentHovered || (!lookedAt && (facts.isSubagent || facts.checkmarkShowing))) {
    return { ...drawn, parts: [], close: false };
  }
  const chosen = facts.isSubagent
    ? SUBAGENT_PARTS
    : lookedAt
      ? setting.hovered.parts
      : setting.resting.parts;
  const parts = PART_ORDER.filter((part) => chosen.includes(part) && hasPart(facts, part));
  // A resting label with nothing to show is no label at all.
  if (!lookedAt && parts.length === 0) return null;
  return { ...drawn, parts, close: look.selected && !facts.isSubagent };
}

/** The glossary's Waiting for input: the turn ended on a question and no new
 *  turn has started. `waitingAwaitingInput` outlives the wait, so it is read
 *  only through this. */
export function waitsForInput(ch: { isActive: boolean; waitingAwaitingInput?: boolean }): boolean {
  return !ch.isActive && ch.waitingAwaitingInput === true;
}

/** The speech bubbles the office draws over a character: the "…" of a
 *  permission request and the checkmark of a turn just done (`waiting`, the
 *  office's name for it). */
export type SpeechBubbleKind = 'permission' | 'waiting';

/**
 * The speech bubble over a character, if any: the "…" while it is in a
 * permission request, else the checkmark while the office shows it.
 *
 * Waiting for input has no bubble of its own. The status comes from the
 * CLI's idle notice (Claude: `idle_prompt`), sent a minute after EVERY turn
 * left unanswered, question or not: a "…" on it stood over every agent that
 * had simply finished. A question the agent is really blocked on (Claude's
 * AskUserQuestion) arrives as a permission request and wears that "…". The
 * notice's own `waiting` report draws no second checkmark either: its turn's
 * checkmark already showed.
 */
export function speechBubbleKind(character: {
  bubbleType: 'permission' | 'waiting' | null;
  /** The status waiting for input (`waitsForInput`). */
  waitingForInput: boolean;
}): SpeechBubbleKind | null {
  if (character.bubbleType === 'waiting' && character.waitingForInput) return null;
  return character.bubbleType;
}

/**
 * Whether a character's speech bubble of `kind` is drawn under `setting`: the
 * permission request's "…" only while the permission bubble switch is on,
 * over agents and sub-agents alike; the Done checkmark always. A bubble not
 * drawn takes no room: the label stands where it would with none.
 */
export function speechBubbleShown(setting: AgentLabelSetting, kind: SpeechBubbleKind): boolean {
  return kind === 'waiting' || setting.permissionBubble;
}

/** Whether resting labels show at all under `setting`: in some status, with
 *  some part. The Furniture labels rest where agents' labels do. */
export function agentLabelsRest(setting: AgentLabelSetting): boolean {
  return setting.resting.statuses.length > 0 && setting.resting.parts.length > 0;
}

/** Whether `view`'s label draws its box: a part that lives in it is shown,
 *  or its close button (a selected agent with no hovered part still gets one,
 *  so it can be closed). A gauge with neither is just the bar. */
export function agentLabelHasBox(view: AgentLabelView): boolean {
  return view.close || view.parts.some((part) => BOX_PARTS.has(part));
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
      return !!agentLabelName(facts);
    case 'branch':
      return !!facts.branch;
    case 'gauge':
      return facts.gauge !== null && !facts.isSubagent;
  }
}
