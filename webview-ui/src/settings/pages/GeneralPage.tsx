import type { CSSProperties } from 'react';
import { useEffect, useId, useRef } from 'react';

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
import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { SettingRow, SwitchRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';

/** General's part of the office. */
export interface GeneralEnv {
  /** Whether the Areas overlay shows outside the Areas edit tool; `null`
   *  where the office has no Areas (the row is left out). */
  showAreas: { on: boolean; toggle: () => void } | null;
  /** Whether headless agents (adopted, no terminal to focus) render
   *  translucent. VS Code only: standalone has no such agents. */
  ghostHeadlessAgents: { on: boolean; toggle: () => void };
}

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
 * The chime's volume: a slider whose value follows the hand at once, and
 * which, once it rests (`SOUND_VOLUME_SETTLE_MS`), saves and plays the chime
 * once at the new volume. A move still settling when the window closes is
 * saved then.
 */
function VolumeRow({
  volume,
  disabled,
  onChange,
  onSettle,
}: {
  volume: number;
  disabled: boolean;
  onChange: (volume: number) => void;
  onSettle: (volume: number) => void;
}) {
  const id = useId();
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; volume: number } | null>(null);
  const settle = useRef(onSettle);
  settle.current = onSettle;
  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      settle.current(pending.current.volume);
    },
    [],
  );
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
            disabled={disabled}
            aria-describedby={`${id}-description`}
            onChange={(e) => {
              const next = Number(e.target.value);
              onChange(next);
              if (pending.current) clearTimeout(pending.current.timer);
              pending.current = {
                volume: next,
                timer: setTimeout(() => {
                  pending.current = null;
                  settle.current(next);
                }, SOUND_VOLUME_SETTLE_MS),
              };
            }}
            className={`pixel-range w-120 ${
              disabled ? 'cursor-default opacity-[var(--btn-disabled-opacity)]' : ''
            }`}
            style={{ '--range-fill': `${fill}%` } as CSSProperties}
          />
          <PixelText text={String(volume)} className="text-sm text-text w-28 justify-end" />
        </div>
      }
    />
  );
}

/** General: the office's look and sound. */
export function GeneralPage({ env }: SettingsPageProps) {
  const { showAreas, ghostHeadlessAgents } = env.general;
  // The office radio's player is a per-browser setting the radio keeps itself.
  const radio = useOfficeRadio();
  const { soundEnabled, sound } = useSoundSettings();
  const changeSound = (next: SoundSetting) => {
    setSoundSetting(next);
    transport.send({ type: 'setSound', sound: next });
  };
  return (
    <>
      <SwitchRow
        name="Sound Notifications"
        description="A chime when an agent finishes its turn or needs you. Off silences every moment below."
        checked={soundEnabled}
        onChange={(next) => {
          setSoundEnabled(next);
          transport.send({ type: 'setSoundEnabled', enabled: next });
        }}
      />
      <VolumeRow
        volume={sound.volume}
        disabled={!soundEnabled}
        onChange={(volume) => setSoundSetting({ ...sound, volume })}
        onSettle={(volume) => {
          changeSound({ ...sound, volume });
          previewChime(volume);
        }}
      />
      {SOUND_MOMENTS.map(({ moment, name, description }) => (
        <SwitchRow
          key={moment}
          name={name}
          description={description}
          checked={sound[moment]}
          disabled={!soundEnabled}
          onChange={(next) => changeSound({ ...sound, [moment]: next })}
        />
      ))}
      <SwitchRow
        name="Music Player"
        description="The office radio's player, at the foot of the office. Kept per browser."
        checked={!radio.hidden}
        onChange={(next) => officeRadio.setHidden(!next)}
      />
      {showAreas && (
        <SwitchRow
          name="Show Areas"
          description="Tint each Area of the office in its colour, not only while editing Areas."
          checked={showAreas.on}
          onChange={showAreas.toggle}
        />
      )}
      {/* VS Code only: the headless agents it ghosts are the ones with no
          terminal of the window to focus. */}
      {!isBrowserRuntime && (
        <SwitchRow
          name="Display Headless as Ghosts"
          description="Draw agents with no terminal in this window (sessions adopted from elsewhere) see-through."
          checked={ghostHeadlessAgents.on}
          onChange={ghostHeadlessAgents.toggle}
        />
      )}
    </>
  );
}
