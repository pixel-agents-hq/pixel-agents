/**
 * Unit tests for the Message dialogs' rules and store: a dialog lingers
 * MESSAGE_DIALOG_LINGER_MS, hovering holds it, it goes
 * MESSAGE_DIALOG_HOVER_GRACE_MS after the pointer leaves but never before its
 * time is up, a press dismisses it, and at most MESSAGE_DIALOG_MAX_SHOWN are
 * shown (the newest).
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { beforeEach, test } from 'vitest';

import {
  MESSAGE_DIALOG_HOVER_GRACE_MS,
  MESSAGE_DIALOG_LINGER_MS,
  MESSAGE_DIALOG_MAX_SHOWN,
} from '../src/constants.js';
import {
  dismissMessageDialog,
  goneAt,
  hoverMessageDialog,
  type MessageDialog,
  messageDialogs,
  nextGoneAt,
  pruneMessageDialogs,
  showMessageDialog,
  stillShown,
  subscribeMessageDialogs,
} from '../src/messages/messageDialogs.js';

const speaker = (id: number) => ({ id, palette: id, repeat: 0, name: `Agent ${id}` });
const message = (text: string) => ({ from: speaker(1), to: [speaker(2)], text, isGist: false });
const texts = () => messageDialogs().map((d) => d.text);
/** The key of the dialog showing `text`. */
const keyOf = (text: string) => messageDialogs().find((d) => d.text === text)!.key;

beforeEach(() => {
  for (const d of [...messageDialogs()]) dismissMessageDialog(d.key);
});

test('the rules: a dialog goes when its time is up; hovered it stays; after a leave, the later of the two', () => {
  const d: MessageDialog = {
    ...message('hi'),
    key: 1,
    shownAt: 1000,
    hovered: false,
    leftAt: null,
  };
  assert.equal(goneAt(d), 1000 + MESSAGE_DIALOG_LINGER_MS);
  assert.equal(goneAt({ ...d, hovered: true }), null);
  // Left early: still its full time.
  assert.equal(goneAt({ ...d, leftAt: 2000 }), 1000 + MESSAGE_DIALOG_LINGER_MS);
  // Left late: the grace after the leave.
  const late = 1000 + MESSAGE_DIALOG_LINGER_MS + 5000;
  assert.equal(goneAt({ ...d, leftAt: late }), late + MESSAGE_DIALOG_HOVER_GRACE_MS);

  const at = 1000 + MESSAGE_DIALOG_LINGER_MS;
  assert.deepEqual(stillShown([d], at - 1), [d]);
  assert.deepEqual(stillShown([d], at), []);
  assert.equal(stillShown([{ ...d, hovered: true }], at + 60_000).length, 1);

  const other = { ...d, key: 2, shownAt: 500 };
  assert.equal(nextGoneAt([d, other]), 500 + MESSAGE_DIALOG_LINGER_MS);
  assert.equal(nextGoneAt([{ ...d, hovered: true }]), null);
  assert.equal(nextGoneAt([]), null);
});

test('a shown dialog lingers its time, then is pruned', () => {
  showMessageDialog(message('hello'), 0);
  pruneMessageDialogs(MESSAGE_DIALOG_LINGER_MS - 1);
  assert.deepEqual(texts(), ['hello']);
  pruneMessageDialogs(MESSAGE_DIALOG_LINGER_MS);
  assert.deepEqual(texts(), []);
});

test('hovering holds a dialog past its time; it goes a grace after the pointer leaves', () => {
  showMessageDialog(message('held'), 0);
  hoverMessageDialog(keyOf('held'), true, 1000);
  pruneMessageDialogs(MESSAGE_DIALOG_LINGER_MS * 10);
  assert.deepEqual(texts(), ['held']);

  const left = MESSAGE_DIALOG_LINGER_MS * 10;
  hoverMessageDialog(keyOf('held'), false, left);
  pruneMessageDialogs(left + MESSAGE_DIALOG_HOVER_GRACE_MS - 1);
  assert.deepEqual(texts(), ['held']);
  pruneMessageDialogs(left + MESSAGE_DIALOG_HOVER_GRACE_MS);
  assert.deepEqual(texts(), []);
});

test('a pointer that leaves early never cuts the time short', () => {
  showMessageDialog(message('brief'), 0);
  hoverMessageDialog(keyOf('brief'), true, 100);
  hoverMessageDialog(keyOf('brief'), false, 200);
  pruneMessageDialogs(200 + MESSAGE_DIALOG_HOVER_GRACE_MS);
  assert.deepEqual(texts(), ['brief']);
  pruneMessageDialogs(MESSAGE_DIALOG_LINGER_MS - 1);
  assert.deepEqual(texts(), ['brief']);
  pruneMessageDialogs(MESSAGE_DIALOG_LINGER_MS);
  assert.deepEqual(texts(), []);
});

test('a press dismisses that dialog alone, at once', () => {
  showMessageDialog(message('one'), 0);
  showMessageDialog(message('two'), 0);
  dismissMessageDialog(keyOf('one'));
  assert.deepEqual(texts(), ['two']);
});

test('at most the newest few are shown: a newer one pushes the oldest out', () => {
  const sent = Array.from({ length: MESSAGE_DIALOG_MAX_SHOWN + 1 }, (_, i) => `m${String(i)}`);
  sent.forEach((text, i) => showMessageDialog(message(text), i));
  assert.deepEqual(texts(), sent.slice(1));
  // Each gets a key of its own.
  assert.equal(new Set(messageDialogs().map((d) => d.key)).size, MESSAGE_DIALOG_MAX_SHOWN);
});

test('a new dialog drops the ones whose time is up, and listeners hear every change', () => {
  let heard = 0;
  const unsubscribe = subscribeMessageDialogs(() => heard++);
  try {
    showMessageDialog(message('old'), 0);
    showMessageDialog(message('new'), MESSAGE_DIALOG_LINGER_MS);
    assert.deepEqual(texts(), ['new']);
    assert.equal(heard, 2);
    // Nothing to prune: no change, nobody told.
    pruneMessageDialogs(MESSAGE_DIALOG_LINGER_MS + 1);
    assert.equal(heard, 2);
  } finally {
    unsubscribe();
  }
});
