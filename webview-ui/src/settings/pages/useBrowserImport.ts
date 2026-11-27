import { useEffect, useRef, useState } from 'react';

import { transport } from '../../transport/index.js';
import { serverToken } from '../../transport/serverToken.js';
import { type ImportFile, importTooLarge, sendImport } from './importSending.js';

/** Where an import is, on either surface. A browser import shows its
 *  progress (`sending`) and its success (`imported`); the host's import
 *  (VS Code) only waits for the server's answer (`waiting`). */
export type ImportState =
  | { phase: 'idle' }
  | { phase: 'waiting' }
  | { phase: 'sending'; share: number }
  | { phase: 'collision'; name: string; replace(): void }
  | { phase: 'refused'; reason: string }
  | { phase: 'imported'; name: string };

/** An import as its row shows it: where it is, and its answer dismissed. */
export interface ImportFlow {
  state: ImportState;
  dismiss(): void;
}

/** A browser import (standalone): send, its progress, and its answer. Only
 *  where the page holds the server token (a read-only office has none). */
export interface BrowserImport extends ImportFlow {
  start(files: ImportFile[], replace?: boolean): void;
}

/** The host's import (VS Code): its picker, then the server's answer. */
export interface HostImport extends ImportFlow {
  start(): void;
}

export function useBrowserImport(): BrowserImport | null {
  const [state, setState] = useState<ImportState>({ phase: 'idle' });
  const busy = useRef(false);
  if (serverToken === null) return null;
  const token = serverToken;
  const start = (files: ImportFile[], replace = false) => {
    if (busy.current) return;
    const tooLarge = importTooLarge(files);
    if (tooLarge) {
      setState({ phase: 'refused', reason: tooLarge });
      return;
    }
    busy.current = true;
    setState({ phase: 'sending', share: 0 });
    void sendImport(files, token, replace, (share) => setState({ phase: 'sending', share })).then(
      (answer) => {
        busy.current = false;
        if (answer.kind === 'imported') setState({ phase: 'imported', name: answer.name });
        else if (answer.kind === 'collision') {
          setState({ phase: 'collision', name: answer.name, replace: () => start(files, true) });
        } else setState({ phase: 'refused', reason: answer.reason });
      },
    );
  };
  return {
    state,
    start,
    dismiss() {
      setState({ phase: 'idle' });
    },
  };
}

export function useHostImport(): HostImport {
  const [state, setState] = useState<ImportState>({ phase: 'idle' });
  useEffect(
    () =>
      transport.onMessage((msg) => {
        if (msg.type === 'externalAssetImportCollision') {
          const { path } = msg;
          setState({
            phase: 'collision',
            name: msg.name,
            replace: () => {
              setState({ phase: 'waiting' });
              transport.send({ type: 'importExternalAsset', path, replace: true });
            },
          });
        } else if (msg.type === 'externalAssetRejected' && msg.import) {
          setState({ phase: 'refused', reason: msg.reason });
        } else if (msg.type === 'externalAssetsLoaded') {
          // The list after a change: kept, or another office's change.
          setState((current) => (current.phase === 'waiting' ? { phase: 'idle' } : current));
        }
      }),
    [],
  );
  return {
    state,
    start() {
      setState({ phase: 'waiting' });
      transport.send({ type: 'importExternalAsset' });
    },
    dismiss() {
      setState({ phase: 'idle' });
    },
  };
}
