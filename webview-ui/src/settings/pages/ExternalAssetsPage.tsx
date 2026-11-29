import { useId, useState } from 'react';

import { Button } from '../../components/ui/Button.js';
import { PixelIcon } from '../../components/ui/PixelIcon.js';
import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { ActionRow, SettingRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';

/** External assets' part of the office. */
export interface ExternalAssetsEnv {
  /** The asset directories added, as the server lists them. */
  directories: string[];
}

/**
 * External assets: folders of furniture, characters and pets read from
 * outside the office. VS Code adds one through its folder picker; the
 * browser has no picker for the host's disk, so it takes a typed path.
 */
export function ExternalAssetsPage({ env, close }: SettingsPageProps) {
  return (
    <>
      {isBrowserRuntime ? (
        <AddByPathRow />
      ) : (
        <ActionRow
          name="Add Asset Directory"
          description="A folder of furniture, characters or pets, read where it is."
          action="Add"
          onAction={() => {
            // The host's picker opens over the office.
            transport.send({ type: 'addExternalAssetDirectory' });
            close();
          }}
        />
      )}
      {env.externalAssets.directories.map((dir) => {
        const name = dir.split(/[/\\]/).pop() ?? dir;
        return (
          <SettingRow
            key={dir}
            name={name}
            description={
              <span className="break-all" title={dir}>
                {dir}
              </span>
            }
            control={
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${name}`}
                title="Remove"
                onClick={() => transport.send({ type: 'removeExternalAssetDirectory', path: dir })}
                className="shrink-0"
              >
                <PixelIcon name="close" />
              </Button>
            }
          />
        );
      })}
    </>
  );
}

function AddByPathRow() {
  const id = useId();
  const [draft, setDraft] = useState('');
  const add = () => {
    const path = draft.trim();
    if (!path) return;
    transport.send({ type: 'addExternalAssetDirectory', path });
    setDraft('');
  };
  return (
    <SettingRow
      name="Add Asset Directory"
      controlId={`${id}-path`}
      descriptionId={`${id}-description`}
      description="A folder of furniture, characters or pets on the host, read where it is. Type its full path."
      below={
        <div className="flex items-center gap-4">
          <input
            id={`${id}-path`}
            type="text"
            value={draft}
            placeholder="Absolute asset directory path"
            aria-describedby={`${id}-description`}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
            className="flex-1 min-w-0 text-sm py-2 px-4 bg-bg-dark border-2 border-border rounded-none text-text"
          />
          <Button variant="default" size="sm" onClick={add} className="shrink-0">
            Add
          </Button>
        </div>
      }
    />
  );
}
