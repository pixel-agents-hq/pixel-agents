import { useEffect, useReducer, useRef } from 'react';

import type { TutorialStatus } from '../../../../core/src/messages.js';
import { reduceTutorialOffer, TUTORIAL_OFFER_START } from '../../tutorial/tutorialOffer.js';
import { ActionRow } from '../rows.js';

/** What the row needs of the office's tutorial (useTutorial). */
export interface TutorialReplay {
  status: TutorialStatus;
  /** The last refusal of a start (tutorialStore), numbered. */
  rejected: { reason: string; seq: number } | null;
  /** Sends the start: the Guide wears one of the cast, drawn at random. */
  start: () => void;
}

/**
 * Help's Replay the Tutorial. A press starts it at once, with no ask and no
 * greeter: the row's own line says what starts, and the Guide joins as any
 * agent does, seated at a free desk, the checklist up. The button holds
 * ("Starting...") until the run is there, when Settings closes; a start the
 * server refused says why under the row. Where the server cannot start one
 * (the Pixel Office MCP off, no terminal) the row says why instead and its
 * button is off. Left out while a run is under way. The flow is
 * tutorialOffer.ts, the Intro's own.
 */
export function TutorialReplayRow({
  tutorial,
  close,
}: {
  tutorial: TutorialReplay;
  close: () => void;
}) {
  const { status, rejected, start } = tutorial;
  const [state, dispatch] = useReducer(reduceTutorialOffer, TUTORIAL_OFFER_START);

  const running = status.run !== undefined;
  useEffect(() => dispatch({ kind: 'status', running }), [running]);
  // A refusal counts only once it is newer than the one on record when the row appeared.
  const seenSeq = useRef(rejected?.seq ?? 0);
  useEffect(() => {
    if (rejected && rejected.seq > seenSeq.current) {
      seenSeq.current = rejected.seq;
      dispatch({ kind: 'rejected', reason: rejected.reason });
    }
  }, [rejected]);
  useEffect(() => {
    if (state.step === 'started') close();
  }, [state.step, close]);

  if (running) return null;
  const starting = state.step === 'starting';
  const blocked = !status.available && !starting;
  return (
    <ActionRow
      name="Replay the Tutorial"
      description={
        blocked ? (
          <span data-testid="tutorial-unavailable">
            {status.unavailableReason ?? "The tutorial can't start here right now."}
          </span>
        ) : (
          'One of your characters shows you around the office, as a real Claude Code agent.'
        )
      }
      action={starting ? 'Starting...' : 'Replay'}
      disabled={blocked || starting}
      error={state.step === 'failed' ? state.reason : null}
      onAction={() => {
        dispatch({ kind: 'retry' });
        dispatch({ kind: 'confirm' });
        start();
      }}
    />
  );
}
