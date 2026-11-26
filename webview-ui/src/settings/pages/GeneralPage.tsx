import { SwitchRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';

/** A setting the office holds and toggles. */
interface Toggle {
  on: boolean;
  toggle: () => void;
}

/** General's part of the office. */
export interface GeneralEnv {
  /** Whether the Areas overlay shows outside the Areas edit tool; `null`
   *  where the office has no Areas (the row is left out). */
  showAreas: Toggle | null;
  watchAllSessions: Toggle;
  /** Whether Headless agents (adopted, no terminal to focus) render
   *  translucent; `null` where the office runs no terminal (every agent is
   *  adopted there, so none is headless and the row is left out). */
  ghostHeadlessAgents: Toggle | null;
}

/** General: the office's look and which sessions it shows. */
export function GeneralPage({ env }: SettingsPageProps) {
  const { showAreas, watchAllSessions, ghostHeadlessAgents } = env.general;
  return (
    <>
      {showAreas && (
        <SwitchRow
          name="Show Areas"
          description="Tint each Area of the office in its colour, not only while editing Areas."
          checked={showAreas.on}
          onChange={showAreas.toggle}
        />
      )}
      <SwitchRow
        name="Watch All Sessions"
        description="Bring in sessions started anywhere on this machine, not only in the office's folders."
        checked={watchAllSessions.on}
        onChange={watchAllSessions.toggle}
      />
      {ghostHeadlessAgents && (
        <SwitchRow
          name="Display Headless as Ghosts"
          description="Draw agents the office has no terminal for (sessions it brought in from elsewhere) see-through."
          checked={ghostHeadlessAgents.on}
          onChange={ghostHeadlessAgents.toggle}
        />
      )}
    </>
  );
}
