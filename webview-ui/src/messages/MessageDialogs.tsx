import { useEffect, useState, useSyncExternalStore } from 'react';

import { CharacterMugShot } from '../components/CharacterMugShot.js';
import {
  INTRO_DIALOG_BOTTOM_PX,
  INTRO_DIALOG_EDGE_MARGIN_PX,
  INTRO_DIALOG_MAX_WIDTH_PX,
  INTRO_DIALOG_MENU_GAP_PX,
  INTRO_DIALOG_TYPE_MS,
  INTRO_DIALOG_Z_INDEX,
  INTRO_SPEAKER_HEIGHT_PX,
  INTRO_SPEAKER_MUG_ZOOM,
  MESSAGE_DIALOG_TYPE_MAX_MS,
} from '../constants.js';
import {
  dismissMessageDialog,
  hoverMessageDialog,
  type MessageDialog,
  messageDialogs,
  type MessageSpeaker,
  nextGoneAt,
  pruneMessageDialogs,
  subscribeMessageDialogs,
} from './messageDialogs.js';

/** A face and a name, as the Intro's speaker stands on its box. */
function Speaker({ who }: { who: MessageSpeaker }) {
  return (
    <span className="message-dialog-who" data-agent-id={who.id}>
      <CharacterMugShot palette={who.palette} repeat={who.repeat} zoom={INTRO_SPEAKER_MUG_ZOOM} />
      <span className="intro-dialog-name">{who.name}</span>
    </span>
  );
}

/** The words, typed out the Intro's way, but in at most MESSAGE_DIALOG_TYPE_MAX_MS. */
function useTyped(text: string): number {
  const [letters, setLetters] = useState(0);
  useEffect(() => {
    const perLetter = Math.min(INTRO_DIALOG_TYPE_MS, MESSAGE_DIALOG_TYPE_MAX_MS / text.length);
    const started = performance.now();
    let frame = requestAnimationFrame(function tick() {
      const typed = Math.min(text.length, Math.floor((performance.now() - started) / perLetter));
      setLetters(typed);
      if (typed < text.length) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [text]);
  return letters;
}

function MessageDialogBox({ dialog }: { dialog: MessageDialog }) {
  const letters = useTyped(dialog.text);
  const toNames = dialog.to.map((t) => t.name).join(', ');
  return (
    <div
      data-testid="message-dialog"
      data-from={dialog.from.id}
      data-to={dialog.to.map((t) => t.id).join(',')}
      role="status"
      aria-label={`${dialog.from.name} to ${toNames}: ${dialog.text}`}
      title="Click to dismiss"
      className="intro-dialog-box relative w-full shrink-0 pt-8 pb-10 px-14 cursor-pointer select-none"
      onPointerEnter={() => hoverMessageDialog(dialog.key, true)}
      onPointerLeave={() => hoverMessageDialog(dialog.key, false)}
      onClick={() => dismissMessageDialog(dialog.key)}
    >
      {/* Who speaks, on the box's top border as the Intro's speaker stands. */}
      <div className="intro-dialog-speaker">
        <Speaker who={dialog.from} />
      </div>
      {/* Whom to, as a mention opening the words (whole at once; the words type). */}
      <p className="message-dialog-text m-0" aria-hidden>
        {dialog.to.map((t) => (
          <span key={t.id} className="message-dialog-mention" data-agent-id={t.id}>
            @{t.name}{' '}
          </span>
        ))}
        <span className={dialog.isGist ? 'message-dialog-gist' : undefined}>
          {dialog.text.slice(0, letters)}
          <span className="invisible">{dialog.text.slice(letters)}</span>
        </span>
      </p>
    </div>
  );
}
/**
 * The Message dialogs at the office's foot, centred like the Intro's box,
 * the newest lowest. Mounted in the office's area; hidden while the Intro is.
 */
export function MessageDialogs({ hidden }: { hidden: boolean }) {
  const dialogs = useSyncExternalStore(subscribeMessageDialogs, messageDialogs);

  // Wake when the next dialog's time is up (a hover holds its own).
  useEffect(() => {
    const at = nextGoneAt(dialogs);
    if (at === null) return;
    const timer = setTimeout(() => pruneMessageDialogs(), Math.max(0, at - Date.now()));
    return () => clearTimeout(timer);
  }, [dialogs]);

  if (hidden || dialogs.length === 0) return null;
  return (
    <div
      data-testid="message-dialogs"
      className="absolute flex flex-col items-stretch pointer-events-none"
      style={{
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: INTRO_DIALOG_BOTTOM_PX,
        width: `min(${INTRO_DIALOG_MAX_WIDTH_PX}px, calc(100% - ${2 * INTRO_DIALOG_EDGE_MARGIN_PX}px))`,
        maxHeight: `calc(100% - ${INTRO_DIALOG_BOTTOM_PX + INTRO_DIALOG_EDGE_MARGIN_PX}px)`,
        gap: INTRO_SPEAKER_HEIGHT_PX + INTRO_DIALOG_MENU_GAP_PX,
        zIndex: INTRO_DIALOG_Z_INDEX,
      }}
    >
      {dialogs.map((d) => (
        <div key={d.key} className="pointer-events-auto">
          <MessageDialogBox dialog={d} />
        </div>
      ))}
    </div>
  );
}
