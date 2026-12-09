/**
 * What the user did for a done tutorial quest, for the Guide to react to (the
 * `tutorial` tool's `whatTheUserDid`): the office's facts now, seen against the
 * ones the quest was done from. Told to the Guide alone, in the words the
 * Pixel Office MCP's own listings use, so it never has to call another tool
 * (which may ask the user's permission) to see what was made.
 */

import type { TutorialQuestId } from '../../../core/src/tutorial/quests.js';
import { getCharacterProfiles } from '../characterProfilesStore.js';
import { readConfig } from '../configPersistence.js';
import type { OfficeOperations } from '../mcp/officeOperations.js';
import { layoutChanges } from './layoutChanges.js';
import type { TutorialFacts } from './tutorialSightings.js';

export function describeTutorialQuest(
  questId: TutorialQuestId,
  from: TutorialFacts,
  office: Pick<OfficeOperations, 'characters' | 'agents'>,
  layoutNow: Record<string, unknown> | null,
  /** The Guide, whose own launch is not the user's agent. */
  guideId: number,
): Record<string, unknown> | null {
  switch (questId) {
    case 'create-character': {
      const had = new Set(from.characterIds);
      const made = office.characters
        .listCharacters()
        .characters.filter((c) => !had.has(c.id))
        .map(({ name, body, parts, colors }) => ({
          name,
          body,
          wearing: Object.fromEntries(Object.entries(parts).map(([slot, p]) => [slot, p.label])),
          colors: Object.fromEntries(
            Object.entries(colors).map(([key, c]) => [key, c.name ?? c.hex ?? 'custom']),
          ),
        }));
      return made.length ? { newCharacters: made } : null;
    }
    case 'add-directory': {
      const had = new Set(from.directoryPaths);
      const cast = getCharacterProfiles();
      const added = readConfig()
        .directories.filter((d) => !had.has(d.path))
        .map((d) => ({
          name: d.name,
          path: d.path,
          defaultCharacters: (d.characters ?? []).map((i) => cast[i]?.name || `character ${i}`),
        }));
      return added.length ? { newDirectories: added } : null;
    }
    case 'launch-agent': {
      const had = new Set(from.agentIds);
      const joined = office.agents
        .listAgents()
        .filter((a) => !had.has(a.id) && a.id !== guideId)
        .map((a) => ({
          id: a.id,
          directory: a.directory?.name ?? null,
          character: a.character?.label ?? null,
          status: a.status,
          activity: a.activity,
          // Null until its first prompt has a title (Claude Code names it after its first reply).
          workingOn: a.conversationTitle,
        }));
      return joined.length ? { newAgents: joined } : null;
    }
    case 'edit-layout': {
      const changes = layoutChanges(from.layoutDoc, layoutNow);
      return Object.keys(changes).length ? { layoutChanges: changes } : null;
    }
  }
}
