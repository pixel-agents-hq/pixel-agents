import { useId, useState } from 'react';

import type {
  ExternalAsset,
  ExternalAssetKind,
  ExternalAssetOrigin,
} from '../../../../core/src/messages.js';
import { Button } from '../../components/ui/Button.js';
import { PixelText } from '../../components/ui/PixelText.js';
import { isBrowserRuntime } from '../../runtime.js';
import { transport } from '../../transport/index.js';
import { ActionRow, SettingRow } from '../rows.js';
import type { SettingsPageProps } from '../settingsEnv.js';
import { ExternalAssetThumbnails } from './ExternalAssetThumbnails.js';

/** External assets' part of the office. */
export interface ExternalAssetsEnv {
  /** The external assets added, as the server lists them. */
  assets: ExternalAsset[];
}

/** How an entry names its kind and origin on the tab. */
const KIND_LABEL: Record<ExternalAssetKind, string> = { pack: 'pack' };
const ORIGIN_LABEL: Record<ExternalAssetOrigin, string> = { linked: 'linked' };
const ORIGIN_MEANS: Record<ExternalAssetOrigin, string> = {
  linked: 'Read where it lives on the host; removing it only forgets it, the files stay.',
};

/**
 * External assets: art the user added beyond the built-ins. An Add control
 * (VS Code: the host's picker; the browser has no picker for the host's disk,
 * so it takes a typed path), a Reload for all, and one entry per asset: its
 * full path, what it is, what it gave the office (counts and thumbnails),
 * every problem the loader found, and its own Reload and Remove.
 */
export function ExternalAssetsPage({ env, close }: SettingsPageProps) {
  const { assets } = env.externalAssets;
  return (
    <>
      {isBrowserRuntime ? (
        <AddByPathRow />
      ) : (
        <ActionRow
          name="Link Asset Pack"
          description="A folder of furniture, characters or pets, read where it is."
          action="Add"
          onAction={() => {
            // The host's picker opens over the office.
            transport.send({ type: 'addLinkedAsset' });
            close();
          }}
        />
      )}
      {assets.length > 0 && (
        <ActionRow
          name="Reload All Assets"
          description="Read every asset's files again, so an edit reaches the office without a restart."
          action="Reload"
          onAction={() => transport.send({ type: 'reloadExternalAssets' })}
        />
      )}
      {assets.length === 0 ? (
        <p className="m-0 py-8 px-12 text-sm text-text-muted">No external assets yet.</p>
      ) : (
        assets.map((asset) => <AssetEntry key={asset.id} asset={asset} />)
      )}
    </>
  );
}

/** "2 furniture · 1 character · 3 pets", leaving out what it has none of. */
function countsText(asset: ExternalAsset): string {
  const { furniture, characters, pets } = asset.counts;
  return [
    furniture > 0 ? `${furniture} furniture` : null,
    characters > 0 ? `${characters} ${characters === 1 ? 'character' : 'characters'}` : null,
    pets > 0 ? `${pets} ${pets === 1 ? 'pet' : 'pets'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

function AssetEntry({ asset }: { asset: ExternalAsset }) {
  const name = asset.path.split(/[/\\]/).filter(Boolean).pop() ?? asset.path;
  const counts = countsText(asset);
  return (
    <SettingRow
      name={name}
      description={
        <span className="break-all" title={asset.path}>
          {asset.path}
        </span>
      }
      control={
        <div className="flex items-center gap-4 shrink-0">
          <Button
            size="sm"
            aria-label={`Reload ${name}`}
            onClick={() => transport.send({ type: 'reloadExternalAssets', id: asset.id })}
          >
            Reload
          </Button>
          <Button
            size="sm"
            aria-label={`Remove ${name}`}
            onClick={() => transport.send({ type: 'removeExternalAsset', id: asset.id })}
          >
            Remove
          </Button>
        </div>
      }
      below={
        <div data-testid="external-asset" data-id={asset.id} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-6 text-sm">
            <span
              className="px-4 border-2 border-border text-text-muted"
              title={ORIGIN_MEANS[asset.origin]}
            >
              {ORIGIN_LABEL[asset.origin]} {KIND_LABEL[asset.kind]}
            </span>
            {counts ? (
              <PixelText text={counts} className="text-text" />
            ) : (
              <span className="text-status-error">Loaded nothing</span>
            )}
          </div>
          <ExternalAssetThumbnails asset={asset} />
          {asset.problems.length > 0 && (
            <ul className="m-0 pl-12 flex flex-col gap-2 text-sm text-warning leading-snug">
              {asset.problems.map((problem, i) => (
                <li key={i} data-testid="external-asset-problem">
                  {problem}
                </li>
              ))}
            </ul>
          )}
        </div>
      }
    />
  );
}

function AddByPathRow() {
  const id = useId();
  const [draft, setDraft] = useState('');
  const add = () => {
    const path = draft.trim();
    if (!path) return;
    transport.send({ type: 'addLinkedAsset', path });
    setDraft('');
  };
  return (
    <SettingRow
      name="Link Asset Pack"
      controlId={`${id}-path`}
      descriptionId={`${id}-description`}
      description="A folder of furniture, characters or pets on the host, read where it is. Type its full path."
      below={
        <div className="flex items-center gap-4">
          <input
            id={`${id}-path`}
            type="text"
            value={draft}
            placeholder="Full path on the host"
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
