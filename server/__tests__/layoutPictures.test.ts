/**
 * layoutPictures.ts alone: a request goes out as one broadcast, the first
 * answer settles it, later ones are ignored, and no answer in time is a
 * refusal that says an office must be open.
 */

import { describe, expect, it } from 'vitest';

import type { ServerMessage } from '../../core/src/messages.js';
import { createLayoutPictures } from '../src/mcp/layoutPictures.js';

function pictures(timeoutMs = 50) {
  const sent: ServerMessage[] = [];
  let n = 0;
  const p = createLayoutPictures({
    broadcast: (m) => sent.push(m),
    newId: () => `req-${++n}`,
    timeoutMs,
  });
  return { p, sent };
}

describe('layout pictures', () => {
  it('the first answer is the picture; a later one is ignored', async () => {
    const { p, sent } = pictures();
    const pending = p.picture({ col: 1, row: 2, cols: 3, rows: 4 }, true);
    expect(sent).toEqual([
      {
        type: 'layoutPictureRequest',
        requestId: 'req-1',
        grid: true,
        area: { col: 1, row: 2, cols: 3, rows: 4 },
      },
    ]);
    p.answer({ requestId: 'req-1', png: Buffer.from('first').toString('base64'), editing: true });
    p.answer({ requestId: 'req-1', png: Buffer.from('second').toString('base64') });
    const outcome = await pending;
    expect(outcome).toEqual({ ok: true, png: Buffer.from('first'), editing: true });
  });

  it('no office answering in time is a refusal naming the way out', async () => {
    const { p } = pictures(10);
    const outcome = await p.picture(undefined, false);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toContain('No open office answered');
  });

  it('an answer to no request (or a stale one) changes nothing; dispose refuses what waits', async () => {
    const { p } = pictures(10_000);
    p.answer({ requestId: 'nope', png: 'AAAA' });
    const pending = p.picture(undefined, false);
    p.dispose();
    expect((await pending).ok).toBe(false);
  });
});
