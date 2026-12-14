import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import type { LayoutPictureRequest } from '../../../core/src/messages.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { transport } from '../transport/index.js';
import { onReconnect } from '../transport/onReconnect.js';
import {
  type AgentLayoutEditEntry,
  agentLayoutEditEntry,
  createLayoutEditingReporter,
  subscribeAgentLayoutEdits,
} from './agentLayoutEdits.js';
import { drawLayoutPicture } from './layoutPicture.js';

export interface AgentLayoutEditControls {
  /** The latest status (what an undo would revert, or why the last one was refused). */
  entry: AgentLayoutEditEntry;
  /** The editor's "Undo <agent>'s edit": the server undoes it, or answers why not. */
  undo: () => void;
}

const undo = () => transport.send({ type: 'undoAgentLayoutEdit' });

/**
 * Agents' layout edits in this office (agentLayoutEdits.ts): reports `editing`
 * — the layout editor open with unsaved changes — to the server's editing lock
 * whenever it changes (and after a reconnect), exposes the undo button's state,
 * and draws the office for picture_layout when the server asks (layoutPicture.ts).
 */
export function useAgentLayoutEdits(
  editing: boolean,
  getOfficeState: () => OfficeState,
): AgentLayoutEditControls {
  const entry = useSyncExternalStore(subscribeAgentLayoutEdits, agentLayoutEditEntry);
  const reporter = useMemo(() => createLayoutEditingReporter((m) => transport.send(m)), []);
  useEffect(() => reporter.report(editing), [reporter, editing]);
  useEffect(() => onReconnect(transport, () => reporter.reconnected()), [reporter]);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  useEffect(
    () =>
      transport.onMessage((msg) => {
        if (msg.type !== 'layoutPictureRequest') return;
        const request = msg as LayoutPictureRequest;
        try {
          const png = drawLayoutPicture(getOfficeState(), request);
          transport.send({
            type: 'layoutPicture',
            requestId: request.requestId,
            png,
            ...(editingRef.current ? { editing: true } : {}),
          });
        } catch (err) {
          transport.send({
            type: 'layoutPicture',
            requestId: request.requestId,
            error: `The office could not draw it: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      }),
    [getOfficeState],
  );
  return { entry, undo };
}
