/**
 * The Pixel Office MCP's tool groups (docs/adr/0010; glossary: Tool group):
 * the parts of the office a tool acts on, which the user sets as one to off,
 * read-only or full in Settings, and the ONE rule that says whether a tool is
 * on. Pure: the stored settings are read and written by configPersistence.ts,
 * and the MCP module (officeMcp.ts) asks `toolOn` per request.
 *
 * What is stored is each group's level and the tools switched by hand, never
 * a list of allowed tools: a tool added by a later release follows its group.
 */

import { isRecord } from '../../../core/src/isRecord.js';

/** The groups, in the order Settings shows them. */
export const TOOL_GROUPS = [
  'layout',
  'characters',
  'agents',
  'directories',
  'shells',
  'help',
] as const;
export type ToolGroup = (typeof TOOL_GROUPS)[number];

/** off = none of its tools; readOnly = its reading tools alone; full = all of them. */
export const TOOL_LEVELS = ['off', 'readOnly', 'full'] as const;
export type ToolLevel = (typeof TOOL_LEVELS)[number];

/** A group with no stored level is at this one. */
export const DEFAULT_TOOL_LEVEL: ToolLevel = 'full';

/** The Pixel Office MCP's tool settings as stored (config.json `officeMcpTools`). */
export interface ToolSettings {
  /** Each group's level; a group absent here is at DEFAULT_TOOL_LEVEL. */
  levels: Partial<Record<ToolGroup, ToolLevel>>;
  /** Tools switched by hand, by name (on = true): each wins over its group's
   *  level, and is kept only where it differs from it. A name no tool has is
   *  ignored; a tool not named follows its group. */
  byHand: Record<string, boolean>;
}

/** Nothing stored: every group at DEFAULT_TOOL_LEVEL, no tool switched by hand. */
export function noToolSettings(): ToolSettings {
  return { levels: {}, byHand: {} };
}

/** Whether `a` and `b` say the same: every group's stored level and every
 *  hand switch alike, whatever order their keys are in. */
export function sameToolSettings(a: ToolSettings, b: ToolSettings): boolean {
  const aHand = Object.keys(a.byHand);
  return (
    TOOL_GROUPS.every((group) => a.levels[group] === b.levels[group]) &&
    aHand.length === Object.keys(b.byHand).length &&
    aHand.every((name) => a.byHand[name] === b.byHand[name])
  );
}

/** What the rule reads of a tool (OfficeTool's declaration). */
export interface GroupedTool {
  name: string;
  /** null: not a setting (the `tutorial` tool), on whenever the MCP is. */
  group: ToolGroup | null;
  changes: boolean;
}

/** Each group's name and line in Settings (and in the off tool's refusal). */
export const TOOL_GROUP_COPY: Readonly<Record<ToolGroup, { title: string; description: string }>> =
  {
    layout: {
      title: 'Layout',
      description:
        'See the floor plan, the furniture catalogue and a picture of the office; edit the layout and undo that edit.',
    },
    characters: {
      title: 'Characters',
      description: 'See the wardrobe and the cast; make or restyle characters and undo that edit.',
    },
    agents: {
      title: 'Agents',
      description:
        'List the agents and read their terminals; message them, walk over to things, launch and close agents.',
    },
    directories: {
      title: 'Directories',
      description: 'See the Directories agents launch into; add, change or remove them.',
    },
    shells: {
      title: 'PC shells',
      description:
        'List and read PC shells (plain terminals on this machine); open, type into and close them.',
    },
    help: {
      title: 'Help',
      description: "Read Pixel Agents' feature guide.",
    },
  };

export function isToolGroup(value: unknown): value is ToolGroup {
  return typeof value === 'string' && (TOOL_GROUPS as readonly string[]).includes(value);
}

export function isToolLevel(value: unknown): value is ToolLevel {
  return typeof value === 'string' && (TOOL_LEVELS as readonly string[]).includes(value);
}

/** A group's level: as stored, else the default. */
export function levelOf(settings: ToolSettings, group: ToolGroup): ToolLevel {
  return settings.levels[group] ?? DEFAULT_TOOL_LEVEL;
}

/** Whether `tool` is on: its hand switch if it has one, else its group's
 *  level against whether it changes. A tool with no group is always on. */
export function toolOn(tool: GroupedTool, settings: ToolSettings): boolean {
  if (tool.group === null) return true;
  const hand = settings.byHand[tool.name];
  if (hand !== undefined) return hand;
  const level = levelOf(settings, tool.group);
  return level === 'full' || (level === 'readOnly' && !tool.changes);
}

/** What the group's level alone gives `tool` (its hand switch left aside). */
function levelGives(tool: GroupedTool, settings: ToolSettings): boolean {
  return toolOn(tool, { levels: settings.levels, byHand: {} });
}

/** `settings` with `tool` switched on or off by hand. A switch that only
 *  repeats what its group's level gives is not kept (an earlier one is
 *  dropped), so a group whose last real difference is undone is back at its
 *  level. A tool with no group is no setting: unchanged. */
export function withHandSwitch(
  settings: ToolSettings,
  tool: GroupedTool,
  on: boolean,
): ToolSettings {
  if (tool.group === null) return settings;
  const byHand = { ...settings.byHand };
  delete byHand[tool.name];
  if (levelGives(tool, settings) !== on) byHand[tool.name] = on;
  return { levels: settings.levels, byHand };
}

/** `settings` with `groups` at `level` and the hand switches of every one of
 *  `tools` in those groups cleared (choosing a level is what the user gets). */
export function withLevels(
  settings: ToolSettings,
  groups: readonly ToolGroup[],
  level: ToolLevel,
  tools: readonly GroupedTool[],
): ToolSettings {
  const levels = { ...settings.levels };
  for (const group of groups) levels[group] = level;
  const cleared = new Set(
    tools.filter((tool) => tool.group && groups.includes(tool.group)).map((tool) => tool.name),
  );
  const byHand = Object.fromEntries(
    Object.entries(settings.byHand).filter(([name]) => !cleared.has(name)),
  );
  return { levels, byHand };
}

/** The level the status shows for `group`: Custom while any of
 *  `groupTools` (the group's tools this office serves) is switched by hand,
 *  else its level. */
export function groupStatusLevel(
  settings: ToolSettings,
  group: ToolGroup,
  groupTools: readonly GroupedTool[],
): ToolLevel | 'custom' {
  return groupTools.some((tool) => settings.byHand[tool.name] !== undefined)
    ? 'custom'
    : levelOf(settings, group);
}

/** What a call to a tool that is off answers: why, and where the user changes it. */
export function toolOffReason(tool: GroupedTool): string {
  const where = tool.group ? ` → ${TOOL_GROUP_COPY[tool.group].title}` : '';
  return (
    `${tool.name} is turned off in Pixel Agents settings (Settings → Pixel Office MCP${where}). ` +
    'Ask the user to turn it on there if this is needed.'
  );
}

/** Stored settings as read from disk: anything malformed is dropped (a group
 *  at the default, a tool following its group). */
function parseToolSettings(raw: unknown): ToolSettings | undefined {
  if (!isRecord(raw)) return undefined;
  const levels: ToolSettings['levels'] = {};
  if (isRecord(raw.levels)) {
    for (const group of TOOL_GROUPS) {
      const level = raw.levels[group];
      if (isToolLevel(level)) levels[group] = level;
    }
  }
  const byHand: ToolSettings['byHand'] = {};
  if (isRecord(raw.byHand)) {
    for (const [name, on] of Object.entries(raw.byHand)) {
      if (typeof on === 'boolean') byHand[name] = on;
    }
  }
  return { levels, byHand };
}

/** Every group at one level (the old read-only switch's migration). */
export function everyGroupAt(level: ToolLevel): ToolSettings['levels'] {
  return Object.fromEntries(TOOL_GROUPS.map((group) => [group, level]));
}

/** The tool settings a config file holds (config.json's `officeMcpTools`),
 *  or, from a file written before tool groups, the old read-only switch
 *  migrated: on = every group read-only; off or absent = nothing stored
 *  (every group full). A file holding `officeMcpTools` is read from that
 *  alone. */
export function storedToolSettings(raw: {
  officeMcpTools?: unknown;
  officeMcpReadOnly?: unknown;
}): ToolSettings | undefined {
  const tools = parseToolSettings(raw.officeMcpTools);
  if (tools) return tools;
  if (raw.officeMcpReadOnly === true) return { levels: everyGroupAt('readOnly'), byHand: {} };
  return undefined;
}

/** Whether `settings` mean what the old read-only switch meant: no group at
 *  full (the rollback shadow, configPersistence's `withReadOnlyShadow`).
 *  Hand switches are not consulted: the file knows them only by name, not
 *  whether the tool changes anything, and being stricter after a rollback (a
 *  changing tool switched on by hand in a read-only group is off there) is the
 *  safe side, while being looser is the hazard. */
export function impliesLegacyReadOnly(settings: ToolSettings): boolean {
  return TOOL_GROUPS.every((group) => levelOf(settings, group) !== 'full');
}
