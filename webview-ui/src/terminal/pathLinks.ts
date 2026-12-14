import type { ILink, ILinkProvider } from '@xterm/xterm';

import type { TerminalBufferLike } from './terminalLinks.js';
import {
  existingPathsOf,
  fileManagerName,
  PathChecks,
  pathsOnLine,
  terminalPathRevealUrl,
  terminalPathsUrl,
} from './terminalPaths.js';

/** The host, as the path links ask it: which printed paths exist on its disk,
 *  and to show one in its file manager. */
export interface PathHost {
  /** The ones of `paths` that exist, or null when it could not be asked. */
  existing(paths: string[]): Promise<string[] | null>;
  reveal(path: string): void;
}

/** The host behind an agent's (or a PC shell's) terminal, over its two routes. */
export function terminalPathHost(agentId: number, token: string): PathHost {
  const post = (url: string, body: unknown): Promise<Response> =>
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  return {
    existing: async (paths) => {
      try {
        const response = await post(terminalPathsUrl(agentId, token), { paths });
        return response.ok ? existingPathsOf(await response.json()) : null;
      } catch {
        return null;
      }
    },
    reveal: (path) => {
      void post(terminalPathRevealUrl(agentId, token), { path }).catch(() => {
        console.warn('[Webview] Showing a terminal path in the file manager failed');
      });
    },
  };
}

/** The slice of an xterm Terminal the path links read (structural, so the
 *  provider runs under the Node test runner). */
interface PathLinkTerminal {
  readonly cols: number;
  readonly buffer: { readonly active: TerminalBufferLike };
  readonly element?: {
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
  };
}

/**
 * Paths printed in the terminal as links: the ones on a hovered row that the
 * host says exist on its disk (whole even where one wraps, pathsOnLine), a
 * click showing the file or folder in the host's file manager. Registered
 * only in an office opened on the server's own machine (TerminalPane): from
 * anywhere else the window would open where its user is not, so a path there
 * stays plain text. `platform` is the browser's (navigator.platform), which
 * is the host's wherever this is registered.
 */
export function terminalPathLinkProvider(
  term: PathLinkTerminal,
  host: PathHost,
  platform: string,
): ILinkProvider {
  const checks = new PathChecks((paths) => host.existing(paths));
  const title = `Show in ${fileManagerName(platform)}`;
  // xterm files every answer under the row hovered when it ARRIVES, so one
  // that comes after the pointer moved on would replace the new row's links
  // with the old row's: only the newest question is answered.
  let asked = 0;

  return {
    provideLinks(y, callback) {
      const question = ++asked;
      const row = y - 1; // xterm hands over 1-based rows
      const onRow = pathsOnLine(term.buffer.active, row, term.cols).filter(
        (p) => p.start.row <= row && row <= p.end.row,
      );
      if (onRow.length === 0) {
        callback(undefined);
        return;
      }
      void checks.existing(onRow.map((p) => p.path)).then((existing) => {
        if (question !== asked) return;
        const links: ILink[] = onRow
          .filter((p) => existing.has(p.path))
          .map((p) => ({
            range: {
              start: { x: p.start.col + 1, y: p.start.row + 1 },
              end: { x: p.end.col + 1, y: p.end.row + 1 },
            },
            text: p.path,
            activate: (_event, text) => host.reveal(text),
            hover: () => term.element?.setAttribute('title', title),
            leave: () => term.element?.removeAttribute('title'),
          }));
        callback(links.length > 0 ? links : undefined);
      });
    },
  };
}
