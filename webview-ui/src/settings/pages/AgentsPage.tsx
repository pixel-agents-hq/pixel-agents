import { useEffect, useState } from 'react';

import { transport } from '../../transport/index.js';
import { TextFieldRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';
import { useSettings } from '../useSettings.js';
import { PermissionModeRow } from './PermissionModeRow.js';

/** Agents' part of the office. */
export interface AgentsEnv {
  /** Whether the office has a terminal to send files to (else the Save Sent
   *  Files To row is left out). */
  terminalAvailable: boolean;
}

/** Agents: how agents launch, where their files go (their labels: Agents → Labels). */
export function AgentsPage({ env }: SettingsPageProps) {
  const { uploadDirectory } = useSettings();
  return (
    <>
      <PermissionModeRow />
      {env.agents.terminalAvailable && uploadDirectory && (
        <UploadDirectoryRow stored={uploadDirectory} />
      )}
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
  const [draft, setDraft] = useState(stored.path);
  useEffect(() => setDraft(stored.path), [stored]);
  return (
    <TextFieldRow
      name="Save Sent Files To"
      description="Where files dropped on a terminal are saved on the host. Empty: Pixel Agents' own folder, where they are deleted after 7 days. A folder you choose is never cleaned."
      value={draft}
      onChange={setDraft}
      onSubmit={() => transport.send({ type: 'setUploadDirectory', path: draft.trim() })}
      action="Save"
      actionDisabled={draft.trim() === stored.path}
      placeholder="Pixel Agents' own folder"
    />
  );
}
