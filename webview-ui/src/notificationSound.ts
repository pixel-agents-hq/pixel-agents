import { SOUND_VOLUME_DEFAULT, type SoundMoment } from '../../core/src/soundSetting.js';
import {
  NOTIFICATION_NOTE_1_HZ,
  NOTIFICATION_NOTE_1_START_SEC,
  NOTIFICATION_NOTE_2_HZ,
  NOTIFICATION_NOTE_2_START_SEC,
  NOTIFICATION_NOTE_DURATION_SEC,
  NOTIFICATION_VOLUME,
  PERMISSION_NOTE_1_HZ,
  PERMISSION_NOTE_1_START_SEC,
  PERMISSION_NOTE_2_HZ,
  PERMISSION_NOTE_2_START_SEC,
  PERMISSION_NOTE_DURATION_SEC,
  PERMISSION_VOLUME,
} from './constants.js';
import { isE2E } from './runtime.js';
import { officeSettings } from './settings/settingsStore.js';

let audioCtx: AudioContext | null = null;

/** Which chime a moment plays: the done chime for a finished turn and for
 *  waiting on input alike, the permission tap for a permission request. */
const CHIME_OF: Record<SoundMoment, 'done' | 'permission'> = {
  turnDone: 'done',
  waitingForInput: 'done',
  permissionRequest: 'permission',
};

/** E2E test hook: append every (attempted) chime to a window-side log under
 *  window.__pixelAgentsTestHooks.playedSounds (namespace and type declared by
 *  testHooks.ts), the volume slider's preview as the moment `preview`.
 *  Records BEFORE the master switch and the moment's switch,
 *  so tests verify dispatch independent of the user's sound settings. Gated
 *  on the e2e harness flag so this unbounded log never grows in a real
 *  session. */
function recordSoundForTests(moment: SoundMoment | 'preview'): void {
  if (!isE2E || typeof window === 'undefined') return;
  if (!window.__pixelAgentsTestHooks) window.__pixelAgentsTestHooks = {};
  if (!window.__pixelAgentsTestHooks.playedSounds) {
    window.__pixelAgentsTestHooks.playedSounds = [];
  }
  window.__pixelAgentsTestHooks.playedSounds.push({
    kind: moment === 'preview' ? 'done' : CHIME_OF[moment],
    moment,
    at: Date.now(),
  });
}

function playNote(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  volume: number,
): void {
  const t = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, t);

  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(t);
  osc.stop(t + duration);
}

/** Each chime's notes (frequency, start), duration and level at the default
 *  volume. */
const CHIMES: Record<
  'done' | 'permission',
  { volume: number; duration: number; notes: ReadonlyArray<readonly [hz: number, start: number]> }
> = {
  // Ascending two-note chime: E5 → E6
  done: {
    volume: NOTIFICATION_VOLUME,
    duration: NOTIFICATION_NOTE_DURATION_SEC,
    notes: [
      [NOTIFICATION_NOTE_1_HZ, NOTIFICATION_NOTE_1_START_SEC],
      [NOTIFICATION_NOTE_2_HZ, NOTIFICATION_NOTE_2_START_SEC],
    ],
  },
  // Descending two-note tap: A5 → E5
  permission: {
    volume: PERMISSION_VOLUME,
    duration: PERMISSION_NOTE_DURATION_SEC,
    notes: [
      [PERMISSION_NOTE_1_HZ, PERMISSION_NOTE_1_START_SEC],
      [PERMISSION_NOTE_2_HZ, PERMISSION_NOTE_2_START_SEC],
    ],
  },
};

/** Play a chime at a volume on the setting's scale (the default = the
 *  chime's original level). */
async function playChimeAt(chime: 'done' | 'permission', volume: number): Promise<void> {
  if (volume <= 0) return;
  const scale = volume / SOUND_VOLUME_DEFAULT;
  try {
    if (!audioCtx) {
      audioCtx = new AudioContext();
    }
    // Resume suspended context (webviews suspend until user gesture)
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    const c = CHIMES[chime];
    for (const [hz, start] of c.notes) playNote(audioCtx, hz, start, c.duration, c.volume * scale);
  } catch {
    // Audio may not be available
  }
}

/** A moment happened: its chime plays at the set volume, unless the master
 *  switch or the moment's own switch is off (settings/settingsStore.ts). */
export function playChime(moment: SoundMoment): void {
  recordSoundForTests(moment);
  const { soundEnabled, sound } = officeSettings();
  if (!soundEnabled || !sound[moment]) return;
  void playChimeAt(CHIME_OF[moment], sound.volume);
}

/** The done chime once at `volume`, whatever the switches: the volume
 *  slider's preview, so it can be set by ear. */
export function previewChime(volume: number): void {
  recordSoundForTests('preview');
  void playChimeAt('done', volume);
}

/** Call from any user-gesture handler to ensure AudioContext is unlocked */
export function unlockAudio(): void {
  try {
    if (!audioCtx) {
      audioCtx = new AudioContext();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
  } catch {
    // ignore
  }
}
