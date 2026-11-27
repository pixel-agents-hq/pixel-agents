import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { ActionRow, SwitchRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';
import { type TutorialReplay, TutorialReplayRow } from './TutorialReplayRow.js';

/** Help's part of the office. */
export interface HelpEnv {
  /** The first-run tour again, its choices starting from what is on now;
   *  absent: not offered here. */
  replayIntro?: () => void;
  /** The tutorial as this office knows it, and its start; absent: no
   *  tutorial on this server. */
  tutorial?: TutorialReplay;
  debugView: { on: boolean; toggle: () => void };
}

/** Help: the things used rarely — the tours, the sessions folder, the debug
 *  view. The Intro closes Settings and starts; the tutorial closes it once
 *  its Guide is there. */
export function HelpPage({ env, close }: SettingsPageProps) {
  const h = env.help;
  return (
    <>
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
      {h.tutorial && <TutorialReplayRow tutorial={h.tutorial} close={close} />}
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
    </>
  );
}
