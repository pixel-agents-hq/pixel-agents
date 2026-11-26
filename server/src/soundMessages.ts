/**
 * The chime's settings on the wire, for both surfaces: the master switch
 * (`setSoundEnabled`) and the sound setting (`setSound`: volume and moments),
 * stored per adapter, answered with `soundUpdated`.
 */

import type { StateAdapter } from '../../core/src/adapter.js';
import type { SetSound, SetSoundEnabled, SoundUpdated } from '../../core/src/messages.js';
import { DEFAULT_SOUND_SETTING, parseSoundSetting } from '../../core/src/soundSetting.js';

/** The adapter keys, both surfaces (FileStateAdapter strips the prefix). */
export const KEY_SOUND_ENABLED = 'pixel-agents.soundEnabled';
export const KEY_SOUND = 'pixel-agents.sound';

/** The adapter's chime settings as stored (an older file reads as the defaults). */
export function soundSettingsOf(adapter: StateAdapter | undefined): Omit<SoundUpdated, 'type'> {
  return {
    soundEnabled: adapter?.getSetting(KEY_SOUND_ENABLED, true) ?? true,
    sound: parseSoundSetting(adapter?.getSetting<unknown>(KEY_SOUND, null)) ?? {
      ...DEFAULT_SOUND_SETTING,
    },
  };
}

/**
 * Store a chime change and tell every office (`broadcast`) what is stored
 * now, read back, so every office plays what its Settings shows. A `setSound`
 * that is not a valid sound setting changes nothing and is answered to its
 * sender alone (`reply`) with the stored one, so its controls snap back.
 */
export function handleSoundMessage(
  msg: SetSoundEnabled | SetSound,
  adapter: StateAdapter | undefined,
  broadcast: (message: SoundUpdated) => void,
  reply: (message: SoundUpdated) => void,
): void {
  if (!adapter) return;
  if (msg.type === 'setSoundEnabled') {
    if (typeof msg.enabled !== 'boolean') return;
    adapter.setSetting(KEY_SOUND_ENABLED, msg.enabled);
  } else {
    const sound = parseSoundSetting(msg.sound);
    if (!sound) {
      reply({ type: 'soundUpdated', ...soundSettingsOf(adapter) });
      return;
    }
    adapter.setSetting(KEY_SOUND, sound);
  }
  broadcast({ type: 'soundUpdated', ...soundSettingsOf(adapter) });
}
