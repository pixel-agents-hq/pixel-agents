import { isRecord } from './isRecord.js';
import type { SoundSetting } from './messages.js';

/** The chime's volume scale: 0 (silent) to this. */
export const SOUND_VOLUME_MAX = 100;

/** The chime's original level: what a user who never moved the slider hears. */
export const SOUND_VOLUME_DEFAULT = 50;

/** A moment the chime plays at, named as the sound setting's flag for it. */
export type SoundMoment = 'turnDone' | 'waitingForInput' | 'permissionRequest';

/** Every moment on at the original level: an older settings file, or none. */
export const DEFAULT_SOUND_SETTING: SoundSetting = {
  volume: SOUND_VOLUME_DEFAULT,
  turnDone: true,
  waitingForInput: true,
  permissionRequest: true,
};

/**
 * The ONE check of a sound setting, for a settings file read and a `setSound`
 * received alike: exactly the four fields, the volume a whole number on the
 * scale, each moment a boolean. Anything else is null, never half-read.
 */
export function parseSoundSetting(raw: unknown): SoundSetting | null {
  if (!isRecord(raw)) return null;
  const keys = Object.keys(raw);
  const { volume, turnDone, waitingForInput, permissionRequest } = raw;
  if (
    keys.length !== Object.keys(DEFAULT_SOUND_SETTING).length ||
    typeof volume !== 'number' ||
    !Number.isInteger(volume) ||
    volume < 0 ||
    volume > SOUND_VOLUME_MAX ||
    typeof turnDone !== 'boolean' ||
    typeof waitingForInput !== 'boolean' ||
    typeof permissionRequest !== 'boolean'
  ) {
    return null;
  }
  return { volume, turnDone, waitingForInput, permissionRequest };
}
