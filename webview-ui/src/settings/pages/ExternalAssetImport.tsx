import { type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react';

import { Button } from '../../components/ui/Button.js';
import { PixelText } from '../../components/ui/PixelText.js';
import { transport } from '../../transport/index.js';
import { ActionRow, SettingRow } from '../rows.js';
import { filesOfDrop, filesOfInput } from './importSending.js';
import type { BrowserImport, ImportState } from './useBrowserImport.js';

/** What Import takes, said once for both surfaces. */
const IMPORT_TAKES =
  'The office keeps its own copy: a pack folder, one furniture (its manifest.json and images) or one image (char_N.png, pet.png). Removing it deletes the copy.';

/** Whether this browser's file picker can take a whole folder. */
const PICKS_FOLDERS =
  typeof HTMLInputElement !== 'undefined' && 'webkitdirectory' in HTMLInputElement.prototype;

/** The whole tab as a drop target for a browser import: files or a folder
 *  dropped anywhere on it are imported. */
export function ImportDropZone({
  importer,
  children,
}: {
  importer: BrowserImport | null;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  if (!importer) return <>{children}</>;
  const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  return (
    <div
      data-testid="external-asset-drop"
      data-dragging={over || undefined}
      className={`flex flex-col ${over ? 'outline-2 outline-dashed outline-accent -outline-offset-4' : ''}`}
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setOver(false);
        void filesOfDrop(e.dataTransfer).then((files) => importer.start(files));
      }}
    >
      {children}
    </div>
  );
}

/** A browser import's row: pick files or a folder (or drop them on the tab),
 *  the progress while sending, and the answer in place. */
export function BrowserImportRow({ importer }: { importer: BrowserImport }) {
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const { state } = importer;
  const sending = state.phase === 'sending';
  const picked = (input: HTMLInputElement) => {
    const files = filesOfInput(input.files);
    input.value = '';
    if (files.length > 0) importer.start(files);
  };
  return (
    <SettingRow
      name="Import Asset"
      description={`From this device: drop files or a folder on this tab, or pick them. ${IMPORT_TAKES}`}
      control={
        <div className="flex items-center gap-4 shrink-0">
          <Button size="sm" disabled={sending} onClick={() => filesInput.current?.click()}>
            Files
          </Button>
          {PICKS_FOLDERS && (
            <Button size="sm" disabled={sending} onClick={() => folderInput.current?.click()}>
              Folder
            </Button>
          )}
          <input
            ref={filesInput}
            type="file"
            multiple
            hidden
            data-testid="external-asset-import-files"
            onChange={(e) => picked(e.currentTarget)}
          />
          <input
            ref={folderInput}
            type="file"
            hidden
            data-testid="external-asset-import-folder"
            // React does not know the attribute: set it on the element.
            {...{ webkitdirectory: '' }}
            onChange={(e) => picked(e.currentTarget)}
          />
        </div>
      }
      below={<ImportStatus state={state} importer={importer} />}
    />
  );
}

function ImportStatus({ state, importer }: { state: ImportState; importer: BrowserImport }) {
  switch (state.phase) {
    case 'idle':
      return null;
    case 'sending':
      return (
        <p role="status" data-testid="external-asset-import-progress" className="m-0 text-sm">
          <PixelText text={`Sending ${String(Math.round(state.share * 100))}%`} />
        </p>
      );
    case 'imported':
      return (
        <p role="status" className="m-0 text-sm text-text-muted">
          Imported {state.name}.
        </p>
      );
    case 'refused':
      return <ImportRefusalLine reason={state.reason} />;
    case 'collision':
      return (
        <CollisionLine
          name={state.name}
          onReplace={() => importer.start(state.files, true)}
          onCancel={() => importer.dismiss()}
        />
      );
  }
}

function ImportRefusalLine({ reason }: { reason: string }) {
  return (
    <p
      role="alert"
      data-testid="external-asset-import-refusal"
      className="m-0 text-sm text-status-error leading-snug break-all"
    >
      Not imported: {reason}
    </p>
  );
}

function CollisionLine({
  name,
  onReplace,
  onCancel,
}: {
  name: string;
  onReplace: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="alert"
      data-testid="external-asset-import-collision"
      className="flex flex-wrap items-center gap-6 text-sm"
    >
      <span className="leading-snug">An imported asset is already named {name}. Replace it?</span>
      <span className="flex items-center gap-4">
        <Button size="sm" variant="accent" onClick={onReplace}>
          Replace
        </Button>
        <Button size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </span>
    </div>
  );
}

/** What the server answered this office's host import (VS Code). */
type HostAnswer =
  { pending: true } | { refused: string } | { collision: string; path: string } | null;

/** The host's import (VS Code): its picker, a file or a folder, copied into
 *  the office's folder; a refusal's reason and a collision's question in place. */
export function HostImportRow() {
  const [answer, setAnswer] = useState<HostAnswer>(null);
  useEffect(
    () =>
      transport.onMessage((msg) => {
        if (msg.type === 'externalAssetImportCollision') {
          setAnswer({ collision: msg.name, path: msg.path });
        } else if (msg.type === 'externalAssetRejected' && msg.import) {
          setAnswer({ refused: msg.reason });
        } else if (msg.type === 'externalAssetsLoaded') {
          // The list after a change: kept, or another office's change.
          setAnswer((current) => (current && 'pending' in current ? null : current));
        }
      }),
    [],
  );
  return (
    <ActionRow
      name="Import Asset"
      description={`Pick a file or a folder on this machine. ${IMPORT_TAKES}`}
      action="Import"
      onAction={() => {
        setAnswer({ pending: true });
        transport.send({ type: 'importExternalAsset' });
      }}
      below={
        answer &&
        ('collision' in answer ? (
          <CollisionLine
            name={answer.collision}
            onReplace={() => {
              setAnswer({ pending: true });
              transport.send({ type: 'importExternalAsset', path: answer.path, replace: true });
            }}
            onCancel={() => setAnswer(null)}
          />
        ) : 'refused' in answer ? (
          <ImportRefusalLine reason={answer.refused} />
        ) : null)
      }
    />
  );
}
