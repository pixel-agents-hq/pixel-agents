import { isBrowserRuntime } from '../../runtime.js';
import { SwitchRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';
import {
  changeGhostHeadlessAgents,
  changeSeatSubagents,
  changeShowAreas,
  changeShowHostDirectories,
  changeWatchAllSessions,
  useSettings,
} from '../useSettings.js';

/** General's part of the office: which of its rows this office has. */
export interface GeneralEnv {
  /** Whether the office has Areas (else the Show Areas row is left out). */
  areasAvailable: boolean;
  /** Whether the office runs terminals: where it runs none every agent is
   *  adopted, so none is headless and the Ghosts row is left out. */
  runsTerminals: boolean;
}

/** General: which sessions and Directories the office shows, and its look. */
export function GeneralPage({ env }: SettingsPageProps) {
  const { areasAvailable, runsTerminals } = env.general;
  const { showAreas, watchAllSessions, ghostHeadlessAgents, seatSubagents, showHostDirectories } =
    useSettings();
  return (
    <>
      <SwitchRow
        name="Watch All Sessions"
        description="Bring in sessions started anywhere on this machine, not only in the office's folders."
        checked={watchAllSessions}
        onChange={() => changeWatchAllSessions(!watchAllSessions)}
      />
      {runsTerminals && (
        <SwitchRow
          name="Display Headless as Ghosts"
          description="Draw agents the office has no terminal for (sessions it brought in from elsewhere) see-through."
          checked={ghostHeadlessAgents}
          onChange={() => changeGhostHeadlessAgents(!ghostHeadlessAgents)}
        />
      )}
      <SwitchRow
        name="Seat Sub-agents at PCs"
        description="Give each new sub-agent a character and a free PC of its own. With no PC free, it stays beside its lead."
        checked={seatSubagents}
        onChange={() => changeSeatSubagents(!seatSubagents)}
      />
      {/* The host's own Directories in the launch drawer, named for what each
          host contributes: VS Code its workspace folders, standalone the
          directory the server was started from. */}
      <SwitchRow
        name={isBrowserRuntime ? 'Show Start Directory' : 'Show Workspace Folders'}
        description={
          isBrowserRuntime
            ? 'List the folder Pixel Agents was started in among the Directories to launch into.'
            : "List this window's workspace folders among the Directories to launch into."
        }
        checked={showHostDirectories}
        onChange={() => changeShowHostDirectories(!showHostDirectories)}
      />
      {areasAvailable && (
        <SwitchRow
          name="Show Areas"
          description="Tint each Area of the office in its colour, not only while editing Areas."
          checked={showAreas}
          onChange={() => changeShowAreas(!showAreas)}
        />
      )}
    </>
  );
}
