import { PixelText } from '../../components/ui/PixelText.js';
import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { ActionRow, SettingRow, SwitchRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';

/** Help's part of the office. */
export interface HelpEnv {
  /** Opens the tutorial's ask; absent: no tutorial on this server, or one is
   *  running (the row is left out). */
  playTutorial?: () => void;
  /** The first-run tour again, its choices starting from what is on now;
   *  absent: not offered here. */
  replayIntro?: () => void;
  debugView: { on: boolean; toggle: () => void };
  /** The running version ('' until the server says). */
  version: string;
}

/** Help: the things used rarely — the tours, the sessions folder, the debug
 *  view, the version. The tours close Settings and start. */
export function HelpPage({ env, close }: SettingsPageProps) {
  const h = env.help;
  return (
    <>
      {h.playTutorial && (
        <ActionRow
          name="Play the Tutorial"
          description="The greeter shows you around the office, as a real Claude Code agent."
          action="Play"
          onAction={() => {
            h.playTutorial?.();
            close();
          }}
        />
      )}
      {h.replayIntro && (
        <ActionRow
          name="Replay the Intro"
          description="The first-run tour again, its choices starting from what is on now."
          action="Replay"
          onAction={() => {
            h.replayIntro?.();
            close();
          }}
        />
      )}
      {/* Opens an OS file manager: impossible in the browser. */}
      {!isBrowserRuntime && (
        <ActionRow
          name="Open Sessions Folder"
          description="The folder where Claude Code keeps this workspace's conversations."
          action="Open"
          onAction={() => {
            transport.send({ type: 'openSessionsFolder' });
            close();
          }}
        />
      )}
      <SwitchRow
        name="Debug View"
        description="Each agent's diagnostics (its transcript, its hooks) over the office."
        checked={h.debugView.on}
        onChange={h.debugView.toggle}
      />
      {h.version && (
        <SettingRow
          name="Version"
          description="The Pixel Agents running this office."
          control={<PixelText text={`v${h.version}`} scale={3} className="shrink-0" />}
        />
      )}
    </>
  );
}
