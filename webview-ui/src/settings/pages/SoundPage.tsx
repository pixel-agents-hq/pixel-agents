import type { CSSProperties } from 'react';
import { useCallback, useEffect, useId, useRef } from 'react';

import type { SoundSetting } from '../../../../core/src/messages.js';
import { SOUND_VOLUME_MAX, type SoundMoment } from '../../../../core/src/soundSetting.js';
import { PixelText } from '../../components/ui/PixelText.js';
import { SOUND_VOLUME_SETTLE_MS } from '../../constants.js';
import { officeRadio } from '../../music/musicEngine.js';
import { useOfficeRadio } from '../../music/useOfficeRadio.js';
import {
  previewChime,
  setSoundEnabled,
  setSoundSetting,
  useSoundSettings,
} from '../../notificationSound.js';
import { transport } from '../../transport/index.js';
import { SettingRow, SubRows, SwitchRow } from '../rows.js';

/** The moments the chime plays at, each with its own switch under the master. */
const SOUND_MOMENTS: ReadonlyArray<{ moment: SoundMoment; name: string; description: string }> = [
  { moment: 'turnDone', name: 'Turn Done', description: 'Chime when an agent finishes its turn.' },
  {
    moment: 'waitingForInput',
    name: 'Waiting for Input',
    description: 'Chime when an agent stops to wait for your answer.',
  },
  {
    moment: 'permissionRequest',
    name: 'Permission Request',
    description: 'Chime when an agent asks for permission to use a tool.',
  },
];

/**
 * The chime's volume: a slider whose value follows the hand at once. A drag
 * saves and plays the chime once, at the volume it ends on, when the pointer
 * lets go: never while it is held, however long it rests. A move with no
 * pointer held (the keyboard) does the same once it rests
 * (`SOUND_VOLUME_SETTLE_MS`). A move not yet saved when the row leaves (the
 * window closing, or Sound Notifications switched off) is saved then, with
 * no chime.
 */
function VolumeRow({
  volume,
  onChange,
  onSave,
  onPreview,
}: {
  volume: number;
  onChange: (volume: number) => void;
  onSave: (volume: number) => void;
  onPreview: (volume: number) => void;
}) {
  const id = useId();
  // The move not saved yet; its timer only while no pointer holds the slider.
  const pending = useRef<{ timer: ReturnType<typeof setTimeout> | null; volume: number } | null>(
    null,
  );
  const held = useRef(false);
  const save = useRef(onSave);
  save.current = onSave;
  const preview = useRef(onPreview);
  preview.current = onPreview;
  /** Save the pending move, playing the chime at it unless the row is leaving. */
  const settle = useCallback((chime: boolean) => {
    const move = pending.current;
    if (!move) return;
    if (move.timer) clearTimeout(move.timer);
    pending.current = null;
    save.current(move.volume);
    if (chime) preview.current(move.volume);
  }, []);
  useEffect(() => {
    // The pointer lets go wherever it is by then, so the window hears it.
    const release = () => {
      if (!held.current) return;
      held.current = false;
      settle(true);
    };
    // ...and a release the window never hears of (outside a VS Code panel's
    // frame) ends with the window losing the pointer's attention.
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', release);
      settle(false);
    };
  }, [settle]);
  const fill = (volume / SOUND_VOLUME_MAX) * 100;
  return (
    <SettingRow
      name="Chime Volume"
      description="How loud the chime is. It plays once at the new volume when you let go."
      controlId={`${id}-volume`}
      descriptionId={`${id}-description`}
      control={
        <div className="flex items-center gap-8 shrink-0">
          <input
            id={`${id}-volume`}
            type="range"
            min={0}
            max={SOUND_VOLUME_MAX}
            value={volume}
            aria-describedby={`${id}-description`}
            onPointerDown={() => {
              held.current = true;
            }}
            onKeyDown={() => {
              // A key moves it: no pointer holds it (whatever a lost release left).
              held.current = false;
            }}
            onChange={(e) => {
              const next = Number(e.target.value);
              onChange(next);
              if (pending.current?.timer) clearTimeout(pending.current.timer);
              pending.current = {
                volume: next,
                timer: held.current ? null : setTimeout(() => settle(true), SOUND_VOLUME_SETTLE_MS),
              };
            }}
            className="pixel-range w-120"
            style={{ '--range-fill': `${fill}%` } as CSSProperties}
          />
          <PixelText text={String(volume)} className="text-sm text-text w-28 justify-end" />
        </div>
      }
    />
  );
}

/**
 * Sound: the office radio's player, then the chime. Sound Notifications, and
 * set in under it Chime Volume and a switch per moment, shown only while it
 * is on (off, they leave the page; what they hold is kept).
 */
export function SoundPage() {
  const { soundEnabled, sound } = useSoundSettings();
  // The office radio's player is a per-browser setting the radio keeps itself.
  const radio = useOfficeRadio();
  const changeSound = (next: SoundSetting) => {
    setSoundSetting(next);
    transport.send({ type: 'setSound', sound: next });
  };
  return (
    <>
      <SwitchRow
        name="Music Player"
        description="The office radio's player, at the foot of the office. Kept per browser."
        checked={!radio.hidden}
        onChange={(next) => officeRadio.setHidden(!next)}
      />
      <SwitchRow
        name="Sound Notifications"
        description="A chime when an agent finishes its turn or needs you. On, you choose its volume and the moments it plays at."
        checked={soundEnabled}
        onChange={(next) => {
          setSoundEnabled(next);
          transport.send({ type: 'setSoundEnabled', enabled: next });
        }}
      />
      {soundEnabled && (
        <SubRows>
          <VolumeRow
            volume={sound.volume}
            onChange={(volume) => setSoundSetting({ ...sound, volume })}
            onSave={(volume) => changeSound({ ...sound, volume })}
            onPreview={previewChime}
          />
          {SOUND_MOMENTS.map(({ moment, name, description }) => (
            <SwitchRow
              key={moment}
              name={name}
              description={description}
              checked={sound[moment]}
              onChange={(next) => changeSound({ ...sound, [moment]: next })}
            />
          ))}
        </SubRows>
      )}
    </>
  );
}
