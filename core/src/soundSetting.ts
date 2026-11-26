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

function isVolume(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= SOUND_VOLUME_MAX;
}

/**
 * The wire's check of a sound setting (a `setSound` received): exactly the
 * four fields, the volume a whole number on the scale, each moment a boolean.
 * Anything else is null, never half-read.
 */
export function parseSoundSetting(raw: unknown): SoundSetting | null {
  if (!isRecord(raw)) return null;
  const { volume, turnDone, waitingForInput, permissionRequest } = raw;
  if (
    Object.keys(raw).length !== Object.keys(DEFAULT_SOUND_SETTING).length ||
    !isVolume(volume) ||
    typeof turnDone !== 'boolean' ||
    typeof waitingForInput !== 'boolean' ||
    typeof permissionRequest !== 'boolean'
  ) {
    return null;
  }
  return { volume, turnDone, waitingForInput, permissionRequest };
}

/**
 * The stored read of a sound setting (a settings file, an adapter's key):
 * per field the stored value where it is valid, else that field's default;
 * keys it does not know are ignored. So a setting saved before a field
 * existed keeps the rest, and one that is not an object reads as the defaults.
 */
export function readSoundSetting(raw: unknown): SoundSetting {
  const obj = isRecord(raw) ? raw : {};
  const flag = (key: SoundMoment): boolean =>
    typeof obj[key] === 'boolean' ? (obj[key] as boolean) : DEFAULT_SOUND_SETTING[key];
  return {
    volume: isVolume(obj.volume) ? obj.volume : DEFAULT_SOUND_SETTING.volume,
    turnDone: flag('turnDone'),
    waitingForInput: flag('waitingForInput'),
    permissionRequest: flag('permissionRequest'),
  };
}
