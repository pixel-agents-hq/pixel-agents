import { useEffect, useId, useState } from 'react';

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
import { BrowserImportRow, HostImportRow, ImportDropZone } from './ExternalAssetImport.js';
import { ExternalAssetThumbnails } from './ExternalAssetThumbnails.js';
import { useBrowserImport } from './useBrowserImport.js';

/** External assets' part of the office. */
export interface ExternalAssetsEnv {
  /** The external assets added, as the server lists them. */
  assets: ExternalAsset[];
}

/** How an entry names its kind and origin on the tab. */
const KIND_LABEL: Record<ExternalAssetKind, string> = {
  pack: 'pack',
  furniture: 'furniture',
  image: 'image',
};
const ORIGIN_LABEL: Record<ExternalAssetOrigin, string> = {
  linked: 'linked',
  imported: 'imported',
};
const ORIGIN_MEANS: Record<ExternalAssetOrigin, string> = {
  linked: 'Read where it lives on the host; removing it only forgets it, the files stay.',
  imported: "The office's own copy on the host; removing it deletes the copy.",
};

/** What Link Asset takes: the three shapes, said once for both adds. */
const LINK_ASSET_TAKES =
  'A pack (a folder of furniture, characters or pets), one furniture (a folder holding its manifest.json) or one image (a character sheet char_N.png, a pet sheet pet.png), read where it is.';

/** A refused add, as the server answered it. */
interface Refusal {
  path: string;
  reason: string;
}

/** The server's newest refusal of an add from this office, until the next add. */
function useAddRefusal(): [Refusal | null, () => void] {
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  useEffect(
    () =>
      transport.onMessage((msg) => {
        // An import's refusal is the Import row's.
        if (msg.type === 'externalAssetRejected' && !msg.import) {
          setRefusal({ path: msg.path, reason: msg.reason });
        }
      }),
    [],
  );
  return [refusal, () => setRefusal(null)];
}

/**
 * External assets: art the user added beyond the built-ins. An Import control
 * (the browser: files or a folder from this device, picked or dropped
 * anywhere on the tab; VS Code: the host's picker), copied for the office to
 * keep. An Add control
 * (VS Code: the host's picker, a file or a folder; the browser has no picker
 * for the host's disk, so it takes a typed path), a Reload for all, and one
 * entry per asset: its full path, what it is (pack, furniture, image), what it
 * gave the office (counts and thumbnails), every problem the loader found, and
 * its own Reload and Remove. A path that is none of the three is refused, with
 * the reason shown under the Add control.
 */
export function ExternalAssetsPage({ env }: SettingsPageProps) {
  const { assets } = env.externalAssets;
  const [refusal, clearRefusal] = useAddRefusal();
  const importer = useBrowserImport();
  return (
    <ImportDropZone importer={isBrowserRuntime ? importer : null}>
      {isBrowserRuntime ? importer && <BrowserImportRow importer={importer} /> : <HostImportRow />}
      {isBrowserRuntime ? (
        <AddByPathRow refusal={refusal} clearRefusal={clearRefusal} />
      ) : (
        <ActionRow
          name="Link Asset"
          description={LINK_ASSET_TAKES}
          action="Add"
          onAction={() => {
            // The host's picker (a file or a folder) opens over the office;
            // Settings stays open to show a refusal's reason.
            clearRefusal();
            transport.send({ type: 'addLinkedAsset' });
          }}
          below={refusal && <RefusalLine refusal={refusal} />}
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
    </ImportDropZone>
  );
}

function RefusalLine({ refusal }: { refusal: Refusal }) {
  return (
    <p
      role="alert"
      data-testid="external-asset-refusal"
      className="m-0 text-sm text-status-error leading-snug break-all"
    >
      Not linked: {refusal.reason}
    </p>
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
  // A folder by its name; an image by its folder too (every pet sheet is a pet.png).
  const parts = asset.path.split(/[/\\]/).filter(Boolean);
  const name = parts.slice(asset.kind === 'image' ? -2 : -1).join('/') || asset.path;
  const counts = countsText(asset);
  // Removing an import deletes the office's copy: said first, then done.
  const [confirming, setConfirming] = useState(false);
  const remove = () => transport.send({ type: 'removeExternalAsset', id: asset.id });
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
            onClick={() => (asset.origin === 'imported' ? setConfirming(true) : remove())}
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
          {confirming && (
            <div
              role="alert"
              data-testid="external-asset-remove-confirm"
              className="flex flex-wrap items-center gap-6 text-sm"
            >
              <span className="leading-snug">
                Removing it deletes the office&apos;s copy of {name}.
              </span>
              <span className="flex items-center gap-4">
                <Button size="sm" variant="accent" onClick={remove}>
                  Delete
                </Button>
                <Button size="sm" onClick={() => setConfirming(false)}>
                  Cancel
                </Button>
              </span>
            </div>
          )}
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

function AddByPathRow({
  refusal,
  clearRefusal,
}: {
  refusal: Refusal | null;
  clearRefusal: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState('');
  // A refused path comes back to the field, to be corrected.
  useEffect(() => {
    if (refusal) setDraft((current) => current || refusal.path);
  }, [refusal]);
  const add = () => {
    const path = draft.trim();
    if (!path) return;
    clearRefusal();
    transport.send({ type: 'addLinkedAsset', path });
    setDraft('');
  };
  return (
    <SettingRow
      name="Link Asset"
      controlId={`${id}-path`}
      descriptionId={`${id}-description`}
      description={`${LINK_ASSET_TAKES} Type its full path on the host.`}
      below={
        <div className="flex flex-col gap-4">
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
          {refusal && <RefusalLine refusal={refusal} />}
        </div>
      }
    />
  );
}
