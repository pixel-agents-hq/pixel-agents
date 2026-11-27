/**
 * Unit tests for hooksStatusStore: what a hooksStatus records per provider
 * (install state, an arrival, the terms when it carries them), and that a
 * provider counts as reported only once its first status arrived.
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { beforeEach, test } from 'vitest';

import {
  handleHooksStatusMessage,
  hooksReported,
  hooksStatusState,
  resetHooksStatusStoreForTests,
} from '../src/settings/hooksStatusStore.js';

beforeEach(() => resetHooksStatusStoreForTests());

test('a status needs a string providerId and a boolean installed', () => {
  assert.equal(handleHooksStatusMessage({ type: 'hooksStatus', providerId: 'claude' }), null);
  assert.equal(handleHooksStatusMessage({ type: 'hooksStatus', installed: true }), null);
  assert.deepEqual(hooksStatusState().seq, {});
});

test('every arrival counts, per provider, even one repeating the value', () => {
  const failed = { type: 'hooksStatus', providerId: 'claude', installed: false };
  assert.deepEqual(handleHooksStatusMessage(failed), { providerId: 'claude', installed: false });
  handleHooksStatusMessage(failed);
  handleHooksStatusMessage({ type: 'hooksStatus', providerId: 'other', installed: true });
  assert.deepEqual(hooksStatusState().seq, { claude: 2, other: 1 });
  assert.deepEqual(hooksStatusState().installed, { claude: false, other: true });
});

test('the terms are kept from the last status that carried both strings', () => {
  handleHooksStatusMessage({
    type: 'hooksStatus',
    providerId: 'claude',
    installed: false,
    headline: 'h',
    disclosure: 'd',
  });
  handleHooksStatusMessage({ type: 'hooksStatus', providerId: 'claude', installed: true });
  assert.deepEqual(hooksStatusState().terms, { claude: { headline: 'h', disclosure: 'd' } });
});

test('a provider is reported once its first status arrived', () => {
  assert.equal(hooksReported('claude'), false);
  handleHooksStatusMessage({ type: 'hooksStatus', providerId: 'claude', installed: false });
  assert.equal(hooksReported('claude'), true);
  assert.equal(hooksReported('other'), false);
});
