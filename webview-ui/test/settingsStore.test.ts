/**
 * Unit tests for settingsStore and externalAssetsStore: the per-adapter
 * settings follow the snapshot and every broadcast, this office's own change
 * shows at once until the server's answer, and what does not validate is
 * dropped (or, for the sound setting, read as the defaults).
 *
 * Run with: npm test
 */

import assert from 'node:assert/strict';

import { beforeEach, test } from 'vitest';

import { DEFAULT_AGENT_LABEL } from '../../core/src/agentLabelSetting.js';
import { DEFAULT_PERMISSION_MODE } from '../../core/src/permissionMode.js';
import { DEFAULT_SOUND_SETTING } from '../../core/src/soundSetting.js';
import {
  externalAssets,
  handleExternalAssetsMessage,
  resetExternalAssetsStoreForTests,
} from '../src/settings/externalAssetsStore.js';
import {
  handleSettingsMessage,
  officeSettings,
  resetSettingsStoreForTests,
  setOwnSettings,
  subscribeSettings,
} from '../src/settings/settingsStore.js';

const sound = { ...DEFAULT_SOUND_SETTING, volume: 30, turnDone: false };
const label = {
  ...DEFAULT_AGENT_LABEL,
  resting: { statuses: ['done' as const], parts: [...DEFAULT_AGENT_LABEL.resting.parts] },
};

beforeEach(() => {
  resetSettingsStoreForTests();
  resetExternalAssetsStoreForTests();
});

test('the defaults before any snapshot', () => {
  const s = officeSettings();
  assert.equal(s.soundEnabled, true);
  assert.deepEqual(s.sound, DEFAULT_SOUND_SETTING);
  assert.deepEqual(s.agentLabel, DEFAULT_AGENT_LABEL);
  assert.equal(s.permissionMode, DEFAULT_PERMISSION_MODE);
  assert.deepEqual(s.offeredPermissionModes, []);
  assert.equal(s.watchAllSessions, false);
  assert.equal(s.ghostHeadlessAgents, false);
  assert.equal(s.seatSubagents, false);
  assert.equal(s.showAreas, false);
  assert.equal(s.showHostDirectories, false);
  assert.equal(s.uploadDirectory, null);
});

test('settingsLoaded is read for these settings and left to the rest of the office', () => {
  const taken = handleSettingsMessage({
    type: 'settingsLoaded',
    soundEnabled: false,
    sound,
    agentLabel: label,
    permissionMode: 'ask',
    offeredPermissionModes: ['ask', 'auto', 'nonsense', 'skip'],
    watchAllSessions: true,
  });
  assert.equal(taken, false);
  const s = officeSettings();
  assert.equal(s.soundEnabled, false);
  assert.deepEqual(s.sound, sound);
  assert.deepEqual(s.agentLabel, label);
  assert.equal(s.permissionMode, 'ask');
  assert.deepEqual(s.offeredPermissionModes, ['ask', 'auto', 'skip']);
});

test("settingsLoaded sets General's switches and the upload folder; a junk value keeps the held one", () => {
  handleSettingsMessage({
    type: 'settingsLoaded',
    watchAllSessions: true,
    ghostHeadlessAgents: true,
    seatSubagents: true,
    showAreas: true,
    showHostDirectories: true,
    uploadDirectory: '/tmp/up',
  });
  const first = officeSettings();
  assert.equal(first.watchAllSessions, true);
  assert.equal(first.ghostHeadlessAgents, true);
  assert.equal(first.seatSubagents, true);
  assert.equal(first.showAreas, true);
  assert.equal(first.showHostDirectories, true);
  assert.deepEqual(first.uploadDirectory, { path: '/tmp/up' });

  handleSettingsMessage({
    type: 'settingsLoaded',
    watchAllSessions: 'yes',
    ghostHeadlessAgents: 1,
    seatSubagents: 'on',
    showAreas: null,
    uploadDirectory: 7,
  });
  const kept = officeSettings();
  assert.equal(kept.watchAllSessions, true);
  assert.equal(kept.ghostHeadlessAgents, true);
  assert.equal(kept.seatSubagents, true);
  assert.equal(kept.showAreas, true);
  assert.equal(kept.showHostDirectories, true);
  assert.equal(kept.uploadDirectory, first.uploadDirectory);

  // The same folder again is a new object, so the Settings field snaps back.
  handleSettingsMessage({ type: 'settingsLoaded', uploadDirectory: '/tmp/up' });
  assert.notEqual(officeSettings().uploadDirectory, first.uploadDirectory);
  assert.deepEqual(officeSettings().uploadDirectory, { path: '/tmp/up' });
});

test("each broadcast is the store's and sets its own setting", () => {
  assert.equal(handleSettingsMessage({ type: 'soundUpdated', soundEnabled: false, sound }), true);
  assert.equal(officeSettings().soundEnabled, false);
  assert.deepEqual(officeSettings().sound, sound);
  assert.equal(handleSettingsMessage({ type: 'agentLabelUpdated', agentLabel: label }), true);
  assert.deepEqual(officeSettings().agentLabel, label);
  assert.equal(handleSettingsMessage({ type: 'permissionModeUpdated', mode: 'skip' }), true);
  assert.equal(officeSettings().permissionMode, 'skip');
  assert.equal(handleSettingsMessage({ type: 'layoutLoaded' }), false);
});

test('what does not validate: the label and the mode are kept, the sound reads as the defaults', () => {
  handleSettingsMessage({ type: 'agentLabelUpdated', agentLabel: label });
  handleSettingsMessage({ type: 'permissionModeUpdated', mode: 'ask' });
  handleSettingsMessage({ type: 'soundUpdated', soundEnabled: false, sound });

  handleSettingsMessage({ type: 'agentLabelUpdated', agentLabel: 'loud' });
  handleSettingsMessage({ type: 'permissionModeUpdated', mode: 'yolo' });
  handleSettingsMessage({ type: 'soundUpdated', soundEnabled: 'yes', sound: { volume: 'x' } });

  const s = officeSettings();
  assert.deepEqual(s.agentLabel, label);
  assert.equal(s.permissionMode, 'ask');
  assert.equal(s.soundEnabled, false, 'a master switch that is not a boolean keeps the one held');
  assert.deepEqual(s.sound, DEFAULT_SOUND_SETTING);
});

test("this office's own change shows at once, and the server's answer settles it", () => {
  let heard = 0;
  const stop = subscribeSettings(() => heard++);
  setOwnSettings({ permissionMode: 'skip' });
  assert.equal(officeSettings().permissionMode, 'skip');
  // A refused change is answered with the setting that stands.
  handleSettingsMessage({ type: 'permissionModeUpdated', mode: 'ask' });
  assert.equal(officeSettings().permissionMode, 'ask');
  assert.equal(heard, 2);
  stop();
});

test('the external assets follow each list, and a list that is not one is ignored', () => {
  assert.deepEqual(externalAssets(), []);
  const list = [{ id: 'a' }];
  assert.equal(handleExternalAssetsMessage({ type: 'externalAssetsLoaded', assets: list }), true);
  assert.equal(externalAssets(), list);
  assert.equal(handleExternalAssetsMessage({ type: 'externalAssetsLoaded', assets: 'x' }), true);
  assert.equal(externalAssets(), list);
  assert.equal(handleExternalAssetsMessage({ type: 'settingsLoaded' }), false);
});
