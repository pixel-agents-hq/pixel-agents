/**
 * How the office presents one agent speaking to others: the sender's
 * character walks over (os.visits.showMessage), and as it reaches its first
 * recipient the Message's dialog opens (messageDialogs); the sender stays
 * there until the dialog closes, then walks back. Used for an
 * `agentMessageShow` and for an agent launched by another with a first
 * message (`agentCreated.launchedBy`), whose character appears on arrival.
 */

import { MESSAGE_DIALOG_ARRIVE_TIMEOUT_MS } from '../constants.js';
import { prefersReducedMotion } from '../hooks/usePresence.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { messageDialogShown, type MessageSpeaker, showMessageDialog } from './messageDialogs.js';

export interface PresentedMessage {
  fromId: number;
  toIds: readonly number[];
  /** One line of it: said for keys, and where the words are absent. */
  gist: string;
  /** The words, when there are some. */
  text?: string;
  /** Whether to open a dialog (false: the walk alone, e.g. a launch with no first message). */
  dialog?: boolean;
}

/** An agent as a dialog names it, taken now (so the dialog outlives it), or null. */
function speakerOf(os: OfficeState, id: number): MessageSpeaker | null {
  const ch = os.characters.get(id);
  const name = os.pieces.nameOf(id);
  return ch && name !== null ? { id, palette: ch.palette, repeat: ch.repeat, name } : null;
}

/**
 * Present a Message. `onArrive` runs once, just before the dialog opens: as
 * the sender reaches its first recipient, at once when it doesn't walk, or
 * after MESSAGE_DIALOG_ARRIVE_TIMEOUT_MS when its walk is cut short.
 */
export function presentMessage(
  os: OfficeState,
  message: PresentedMessage,
  onArrive?: () => void,
): void {
  // Faces and names as they are now (a sender that leaves meanwhile is still
  // named), filled in on arrival for one that only appears then.
  const ids = [message.fromId, ...message.toIds];
  const now = new Map(ids.map((id) => [id, speakerOf(os, id)]));
  const speaker = (id: number): MessageSpeaker | null => speakerOf(os, id) ?? now.get(id) ?? null;
  let arrived = false;
  let key: number | null = null;
  const arrive = (): void => {
    if (arrived) return;
    arrived = true;
    onArrive?.();
    if (message.dialog === false) return;
    const from = speaker(message.fromId);
    const to = message.toIds.map(speaker).filter((s): s is MessageSpeaker => s !== null);
    if (!from || to.length === 0) return;
    key = showMessageDialog({
      from,
      to,
      text: message.text ?? message.gist,
      isGist: message.text === undefined,
    });
  };
  const walking = os.visits.showMessage(message.fromId, message.toIds, message.gist, {
    walk: !prefersReducedMotion(),
    onArrive: arrive,
    holdWhile: () => key !== null && messageDialogShown(key),
  });
  if (walking) setTimeout(arrive, MESSAGE_DIALOG_ARRIVE_TIMEOUT_MS);
  else arrive();
}
