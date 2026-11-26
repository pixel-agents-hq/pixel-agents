import { useRef, useState } from 'react';

import { serverToken } from '../../transport/serverToken.js';
import { type ImportFile, importTooLarge, sendImport } from './importSending.js';

/** Where a browser import is. */
export type ImportState =
  | { phase: 'idle' }
  | { phase: 'sending'; share: number }
  | { phase: 'collision'; name: string; files: ImportFile[] }
  | { phase: 'refused'; reason: string }
  | { phase: 'imported'; name: string };

/** A browser import (standalone): send, its progress, and its answer. Only
 *  where the page holds the server token (a read-only office has none). */
export interface BrowserImport {
  state: ImportState;
  start(files: ImportFile[], replace?: boolean): void;
  dismiss(): void;
}

export function useBrowserImport(): BrowserImport | null {
  const [state, setState] = useState<ImportState>({ phase: 'idle' });
  const busy = useRef(false);
  if (serverToken === null) return null;
  const token = serverToken;
  return {
    state,
    start(files, replace = false) {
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
            setState({ phase: 'collision', name: answer.name, files });
          } else setState({ phase: 'refused', reason: answer.reason });
        },
      );
    },
    dismiss() {
      setState({ phase: 'idle' });
    },
  };
}
