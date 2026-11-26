import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { type Json, useStandaloneOffice, waitFor } from './helpers/officeMcpHarness.js';

/**
 * The chime's settings over a composed standalone office's /ws: the master
 * switch (`setSoundEnabled`) and the sound setting (`setSound`: the volume
 * and a switch per moment), per adapter, in the settings snapshot, and
 * carried to every office open on the adapter.
 */

/** What an office is told with no sound setting stored: every moment on, at the original level. */
const DEFAULTS = { volume: 50, turnDone: true, waitingForInput: true, permissionRequest: true };

function configPath(home: string): string {
  return path.join(home, '.pixel-agents', 'config.json');
}

function storedConfig(home: string): Json {
  return JSON.parse(fs.readFileSync(configPath(home), 'utf8')) as Json;
}

function settingsOf(received: Json[]): Json {
  const loaded = received.filter((m) => m.type === 'settingsLoaded');
  return loaded[loaded.length - 1];
}

describe('sound settings over /ws', () => {
  const h = useStandaloneOffice({
    name: 'pxl-sound',
    // A settings file from before the sound setting: sound turned off, nothing else.
    prepare: ({ home }) => {
      fs.mkdirSync(path.dirname(configPath(home)), { recursive: true });
      fs.writeFileSync(
        configPath(home),
        JSON.stringify({ vscode: {}, standalone: { soundEnabled: false } }),
      );
    },
  });

  const soundUpdates = (received: Json[], from = 0) =>
    received.slice(from).filter((m) => m.type === 'soundUpdated');

  it('reads an older settings file as every moment on at the original volume, the master switch kept', () => {
    const settings = settingsOf(h.received);
    expect(settings.soundEnabled).toBe(false);
    expect(settings.sound).toEqual(DEFAULTS);
  });

  it('a sound setting round-trips: stored for this adapter, told to every office, sent on the next connect', async () => {
    const other = await h.connectOffice();
    const sound = { volume: 80, turnDone: false, waitingForInput: true, permissionRequest: false };

    h.send({ type: 'setSound', sound });

    const expected = { type: 'soundUpdated', soundEnabled: false, sound };
    await waitFor(() => soundUpdates(h.received).length > 0, 'the sender told');
    await waitFor(() => soundUpdates(other.received).length > 0, 'the other office told');
    expect(soundUpdates(h.received)).toEqual([expected]);
    expect(soundUpdates(other.received)).toEqual([expected]);

    // Per adapter: the standalone namespace holds it, VS Code's does not.
    expect(storedConfig(h.home).standalone.sound).toEqual(sound);
    expect(storedConfig(h.home).vscode.sound ?? DEFAULTS).toEqual(DEFAULTS);

    const later = await h.connectOffice();
    expect(settingsOf(later.received).sound).toEqual(sound);
  });

  it('the master switch reaches every office with the sound setting it gates', async () => {
    const other = await h.connectOffice();

    h.send({ type: 'setSoundEnabled', enabled: true });

    await waitFor(() => soundUpdates(other.received).length > 0, 'the other office told');
    expect(soundUpdates(other.received)).toEqual([
      { type: 'soundUpdated', soundEnabled: true, sound: DEFAULTS },
    ]);
    expect(storedConfig(h.home).standalone.soundEnabled).toBe(true);
  });

  it.each([
    ['a volume past the scale', { ...DEFAULTS, volume: 101 }],
    ['a volume below it', { ...DEFAULTS, volume: -1 }],
    ['a fractional volume', { ...DEFAULTS, volume: 12.5 }],
    ['a moment that is not a boolean', { ...DEFAULTS, turnDone: 'yes' }],
    ['a moment missing', { volume: 40, turnDone: true, waitingForInput: true }],
    ['a field it does not know', { ...DEFAULTS, loud: true }],
    ['no object at all', 70],
  ])('refuses %s and re-sends the stored setting to the sender alone', async (_what, sound) => {
    const stored = { volume: 30, turnDone: true, waitingForInput: false, permissionRequest: true };
    h.send({ type: 'setSound', sound: stored });
    await waitFor(() => soundUpdates(h.received).length > 0, 'the accepted setting');
    const other = await h.connectOffice();
    const before = h.received.length;

    h.send({ type: 'setSound', sound });

    await waitFor(() => soundUpdates(h.received, before).length > 0, 'the stored setting re-sent');
    expect(soundUpdates(h.received, before)).toEqual([
      { type: 'soundUpdated', soundEnabled: false, sound: stored },
    ]);
    expect(storedConfig(h.home).standalone.sound).toEqual(stored);
    // Nothing changed, so no other office hears of it.
    expect(soundUpdates(other.received)).toEqual([]);
  });

  it('refuses a read-only office and tells it the truth, changing nothing', async () => {
    const viewer = await h.connectOffice({ privileged: false });
    const before = viewer.received.length;

    h.send(
      {
        type: 'setSound',
        sound: { volume: 0, turnDone: false, waitingForInput: false, permissionRequest: false },
      },
      viewer.socket,
    );

    await waitFor(
      () => viewer.received.slice(before).find((m) => m.type === 'settingsLoaded'),
      'the truth re-sent',
    );
    expect(settingsOf(viewer.received).sound).toEqual(DEFAULTS);
    expect(storedConfig(h.home).standalone.sound ?? DEFAULTS).toEqual(DEFAULTS);
    expect(soundUpdates(h.received)).toEqual([]);
  });
});
