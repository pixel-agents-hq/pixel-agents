import { officeRadio } from '../../music/musicEngine.js';
import { useOfficeRadio } from '../../music/useOfficeRadio.js';
import { isBrowserRuntime } from '../../runtime.js';
import { SwitchRow } from '../rows.js';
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

/** General: the office's look. */
export function GeneralPage({ env }: SettingsPageProps) {
  const { showAreas, ghostHeadlessAgents } = env.general;
  // The office radio's player is a per-browser setting the radio keeps itself.
  const radio = useOfficeRadio();
  return (
    <>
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
