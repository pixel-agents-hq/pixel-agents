import { useEffect, useId, useState } from 'react';

import { Button } from '../../components/ui/Button.js';
import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { SettingRow, SwitchRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';

/** A setting the office holds and toggles. */
interface Toggle {
  on: boolean;
  toggle: () => void;
}

/** Agents' part of the office. */
export interface AgentsEnv {
  /** The permission posture the host applies to every launch from here. */
  bypassPermissions: Toggle;
  watchAllSessions: Toggle;
  /** Whether the launch drawer lists the host's own Directories. */
  showHostDirectories: Toggle;
  /** Where the host saves files sent to a terminal; null leaves the row out
   *  (no terminal here to send files to). */
  uploadDirectory: { path: string } | null;
  alwaysShowLabels: Toggle;
}

/** Agents: how agents launch, which sessions join, where their files go, their labels. */
export function AgentsPage({ env }: SettingsPageProps) {
  const a = env.agents;
  return (
    <>
      {/* Set once instead of per launch: while on, the host adds the CLI's
          skip-permissions flag to every agent it launches. */}
      <SwitchRow
        name="Skip Permissions"
        warning
        description="Agents launched from the office run every tool without asking first. Only for work you trust."
        checked={a.bypassPermissions.on}
        onChange={a.bypassPermissions.toggle}
      />
      <SwitchRow
        name="Watch All Sessions"
        description="Bring in sessions started anywhere on this machine, not only in the office's folders."
        checked={a.watchAllSessions.on}
        onChange={a.watchAllSessions.toggle}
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
        checked={a.showHostDirectories.on}
        onChange={a.showHostDirectories.toggle}
      />
      {a.uploadDirectory && <UploadDirectoryRow stored={a.uploadDirectory} />}
      <SwitchRow
        name="Always Show Labels"
        description="Keep every agent's label over its character, not only while it is hovered."
        checked={a.alwaysShowLabels.on}
        onChange={a.alwaysShowLabels.toggle}
      />
    </>
  );
}

/**
 * Where files sent to a terminal (dropped on it, or attached from the phone)
 * are saved on the host. The browser has no directory picker for another
 * machine's disk, so the path is typed: absolute or under `~`; emptied, it
 * goes back to Pixel Agents' own folder on the host, where files are deleted
 * after a week (a folder typed here is never cleaned). The server answers
 * every save with the folder that now stands, which is what the field then
 * shows — a refused path snaps back.
 */
function UploadDirectoryRow({ stored }: { stored: { path: string } }) {
  const id = useId();
  const [draft, setDraft] = useState(stored.path);
  useEffect(() => setDraft(stored.path), [stored]);
  const save = () => transport.send({ type: 'setUploadDirectory', path: draft.trim() });
  return (
    <SettingRow
      name="Save Sent Files To"
      controlId={`${id}-path`}
      descriptionId={`${id}-description`}
      description="Where files dropped on a terminal are saved on the host. Empty: Pixel Agents' own folder, where they are deleted after 7 days. A folder you choose is never cleaned."
      below={
        <div className="flex items-center gap-4">
          <input
            id={`${id}-path`}
            type="text"
            value={draft}
            placeholder="Pixel Agents' own folder"
            aria-describedby={`${id}-description`}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
            }}
            className="flex-1 min-w-0 text-sm py-2 px-4 bg-bg-dark border-2 border-border rounded-none text-text"
          />
          <Button
            variant="default"
            size="sm"
            onClick={save}
            disabled={draft.trim() === stored.path}
            className="shrink-0"
          >
            Save
          </Button>
        </div>
      }
    />
  );
}
