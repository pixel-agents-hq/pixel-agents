/**
 * The Message dialogs: one box per Message an agent sent another (through the
 * Pixel Office MCP or its CLI's own session messaging, `agentMessageShow`),
 * at the office's foot, held outside React like usage/usageStore.ts.
 *
 * A dialog stays MESSAGE_DIALOG_LINGER_MS, or until pressed away. Hovering it
 * holds it: it goes MESSAGE_DIALOG_HOVER_GRACE_MS after the pointer leaves,
 * and never before its time is up. At most MESSAGE_DIALOG_MAX_SHOWN at once:
 * a newer one pushes the oldest out.
 *
 * Who spoke and to whom is taken as the Message arrives (face and name), so a
 * dialog still says it after its sender leaves the office.
 */

import {
  MESSAGE_DIALOG_HOVER_GRACE_MS,
  MESSAGE_DIALOG_LINGER_MS,
  MESSAGE_DIALOG_MAX_SHOWN,
} from '../constants.js';

/** An agent as a dialog names it: its face (look) and its label. */
export interface MessageSpeaker {
  id: number;
  palette: number;
  repeat: number;
  name: string;
}

export interface MessageDialog {
  key: number;
  from: MessageSpeaker;
  to: MessageSpeaker[];
  /** The words sent, else (keys pressed) the sender's gist of them. */
  text: string;
  /** Whether the words are a gist (keys pressed), not the Message's own. */
  isGist: boolean;
  shownAt: number;
  hovered: boolean;
  /** When the pointer last left it, or null. */
  leftAt: number | null;
}

/** When `d` goes, or null while it is hovered (it stays). */
export function goneAt(d: MessageDialog): number | null {
  if (d.hovered) return null;
  const timeUp = d.shownAt + MESSAGE_DIALOG_LINGER_MS;
  return d.leftAt === null ? timeUp : Math.max(timeUp, d.leftAt + MESSAGE_DIALOG_HOVER_GRACE_MS);
}

/** The dialogs still shown at `now`. */
export function stillShown(dialogs: readonly MessageDialog[], now: number): MessageDialog[] {
  return dialogs.filter((d) => {
    const at = goneAt(d);
    return at === null || now < at;
  });
}

/** The next time a dialog goes, or null when none will by itself. */
export function nextGoneAt(dialogs: readonly MessageDialog[]): number | null {
  const times = dialogs.map(goneAt).filter((t): t is number => t !== null);
  return times.length > 0 ? Math.min(...times) : null;
}

// ── The store ───────────────────────────────────────────────

let dialogs: MessageDialog[] = [];
let nextKey = 1;
const listeners = new Set<() => void>();

function set(next: MessageDialog[]): void {
  dialogs = next;
  for (const listener of listeners) listener();
}

/** Show a Message (useExtensionMessages, on `agentMessageShow`). */
export function showMessageDialog(
  message: Pick<MessageDialog, 'from' | 'to' | 'text' | 'isGist'>,
  now: number = Date.now(),
): number {
  const shown = stillShown(dialogs, now);
  const dialog: MessageDialog = {
    ...message,
    key: nextKey++,
    shownAt: now,
    hovered: false,
    leftAt: null,
  };
  set([...shown, dialog].slice(-MESSAGE_DIALOG_MAX_SHOWN));
  return dialog.key;
}

/** Whether dialog `key` still shows at `now` (its sender stays beside its recipient). */
export function messageDialogShown(key: number, now: number = Date.now()): boolean {
  return (
    stillShown(
      dialogs.filter((d) => d.key === key),
      now,
    ).length > 0
  );
}

/** The pointer entered (`true`) or left a dialog. */
export function hoverMessageDialog(key: number, hovered: boolean, now: number = Date.now()): void {
  set(
    dialogs.map((d) => (d.key === key ? { ...d, hovered, leftAt: hovered ? d.leftAt : now } : d)),
  );
}

/** A dialog pressed away. */
export function dismissMessageDialog(key: number): void {
  set(dialogs.filter((d) => d.key !== key));
}

/** Drop the dialogs whose time is up (MessageDialogs' timer). */
export function pruneMessageDialogs(now: number = Date.now()): void {
  const shown = stillShown(dialogs, now);
  if (shown.length !== dialogs.length) set(shown);
}

export function messageDialogs(): readonly MessageDialog[] {
  return dialogs;
}

export function subscribeMessageDialogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
