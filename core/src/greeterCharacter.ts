import { type CharacterProfile, GREETER_CHARACTER_ID } from './characterProfiles.js';

export { GREETER_CHARACTER_ID };

/** The greeter's character as a palette index: the profile whose id is
 *  GREETER_CHARACTER_ID, else the first in the cast. */
export function greeterPalette(profiles: readonly CharacterProfile[]): number {
  const index = profiles.findIndex((p) => p.id === GREETER_CHARACTER_ID);
  return index >= 0 ? index : 0;
}

/** A replay's character (Settings → Replay the Intro, Replay the Tutorial):
 *  any one of the cast, drawn by `pick` in [0, 1). The first run's is always
 *  the greeter's own (greeterPalette). */
export function replayPalette(profiles: readonly CharacterProfile[], pick: number): number {
  if (profiles.length === 0) return 0;
  return Math.min(profiles.length - 1, Math.max(0, Math.floor(pick * profiles.length)));
}
