/**
 * Pictures of the layout for picture_layout: the office draws them, never the
 * server. A request goes to every privileged office open (one broadcast,
 * `layoutPictureRequest`); the first `layoutPicture` answer with its id is the
 * picture, later ones are ignored. No office open, or none answering in time
 * (a phone asleep, a VS Code panel shut), is a refusal: a second renderer on
 * the server would have to be kept in step with the office's own.
 */

import type { LayoutPictureRequest, ServerMessage, TileRect } from '../../../core/src/messages.js';
import { LAYOUT_PICTURE_TIMEOUT_MS } from '../constants.js';

/** A picture, or why there is none. `editing`: the office drawing it had unsaved
 *  layout-editor changes, which the picture shows. */
export type LayoutPictureOutcome =
  { ok: true; png: Buffer; editing: boolean } | { ok: false; reason: string };

export interface LayoutPictures {
  /** Ask the open offices for a picture; settles with the first answer, or a refusal. */
  picture(area: TileRect | undefined, grid: boolean): Promise<LayoutPictureOutcome>;
  /** An office's `layoutPicture`. */
  answer(message: Record<string, unknown>): void;
  /** Refuse every request still waiting (shutdown). */
  dispose(): void;
}

const NO_OFFICE =
  'No open office answered: the office draws the picture, so it needs one open ' +
  '(a browser tab or the VS Code panel, awake). Ask the user to open it, or use ' +
  "get_layout's `tiles` map.";

export function createLayoutPictures(deps: {
  broadcast(message: ServerMessage): void;
  newId(): string;
  timeoutMs?: number;
}): LayoutPictures {
  const waiting = new Map<
    string,
    { settle(outcome: LayoutPictureOutcome): void; timer: ReturnType<typeof setTimeout> }
  >();

  const settle = (id: string, outcome: LayoutPictureOutcome) => {
    const entry = waiting.get(id);
    if (!entry) return;
    waiting.delete(id);
    clearTimeout(entry.timer);
    entry.settle(outcome);
  };

  return {
    picture(area, grid) {
      const requestId = deps.newId();
      return new Promise<LayoutPictureOutcome>((resolve) => {
        const timer = setTimeout(
          () => settle(requestId, { ok: false, reason: NO_OFFICE }),
          deps.timeoutMs ?? LAYOUT_PICTURE_TIMEOUT_MS,
        );
        waiting.set(requestId, { settle: resolve, timer });
        const request: LayoutPictureRequest = {
          type: 'layoutPictureRequest',
          requestId,
          grid,
          ...(area ? { area } : {}),
        };
        deps.broadcast(request);
      });
    },

    answer(message) {
      const { requestId, png, error, editing } = message;
      if (typeof requestId !== 'string') return;
      if (typeof png === 'string' && png) {
        settle(requestId, {
          ok: true,
          png: Buffer.from(png, 'base64'),
          editing: editing === true,
        });
      } else if (typeof error === 'string') {
        settle(requestId, { ok: false, reason: error });
      }
    },

    dispose() {
      for (const id of [...waiting.keys()]) {
        settle(id, { ok: false, reason: 'The office is shutting down.' });
      }
    },
  };
}
