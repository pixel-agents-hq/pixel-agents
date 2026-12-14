/**
 * The agent label setting over a composed standalone office's /ws: what
 * `settingsLoaded` carries, a `setAgentLabel` saved and heard by every office,
 * a malformed or read-only one refused, and the retired `alwaysShowLabels`
 * flag migrated on read.
 */

import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { type Json, useStandaloneOffice, waitFor } from './helpers/officeMcpHarness.js';

const configPath = (home: string) => path.join(home, '.pixel-agents', 'config.json');

function storedStandalone(home: string): Json {
  return (JSON.parse(fs.readFileSync(configPath(home), 'utf8')) as Json).standalone as Json;
}

function settingsOf(received: Json[]): Json {
  const settings = received.find((m) => m.type === 'settingsLoaded');
  if (!settings) throw new Error('no settingsLoaded');
  return settings;
}

const EVERY_PART = ['dot', 'name', 'teamRole', 'activity', 'directory', 'branch', 'gauge'];

/** The setting resting in `statuses`, everything else at its default. */
function restingIn(...statuses: string[]): Json {
  return {
    resting: { statuses, parts: EVERY_PART },
    hovered: { parts: EVERY_PART },
    size: 'normal',
    restingOpacity: 75,
    permissionBubble: true,
  };
}

const DEFAULT = restingIn();

function labelUpdates(received: Json[], from = 0): Json[] {
  return received.slice(from).filter((m) => m.type === 'agentLabelUpdated');
}

describe('agent label setting: a fresh office', () => {
  const h = useStandaloneOffice({ name: 'pxl-agent-label' });

  it('starts with no resting label in any status, every part, the normal size, at 75%', () => {
    expect(settingsOf(h.received).agentLabel).toEqual(DEFAULT);
  });

  it('saves a setting, tells every office, and hands it to the next one', async () => {
    const other = await h.connectOffice();
    const before = other.received.length;
    const setting = {
      resting: { statuses: ['done', 'active'], parts: ['gauge', 'dot'] },
      hovered: { parts: ['name', 'activity'] },
      size: 'large',
      restingOpacity: 50,
      permissionBubble: false,
    };
    h.send({ type: 'setAgentLabel', agentLabel: setting });

    // Canonical order, each office told: the sender and the other.
    const canonical = {
      resting: { statuses: ['active', 'done'], parts: ['dot', 'gauge'] },
      hovered: { parts: ['name', 'activity'] },
      size: 'large',
      restingOpacity: 50,
      permissionBubble: false,
    };
    const heard = await waitFor(() => labelUpdates(other.received, before)[0], 'the broadcast');
    expect(heard.agentLabel).toEqual(canonical);
    await waitFor(() => labelUpdates(h.received)[0], 'the echo to the sender');
    expect(storedStandalone(h.home).agentLabel).toEqual(canonical);

    const next = await h.connectOffice();
    expect(settingsOf(next.received).agentLabel).toEqual(canonical);
  });

  it.each([
    ['an unknown status', { resting: { statuses: ['active', 'sleeping'] } }],
    ['an unknown part', { ...DEFAULT, resting: { statuses: [], parts: ['dot', 'avatar'] } }],
    ['an unknown hovered part', { ...DEFAULT, hovered: { parts: ['portrait'] } }],
    ['an unknown size', { ...DEFAULT, size: 'huge' }],
    ['an opacity off the steps', { ...DEFAULT, restingOpacity: 0.75 }],
    ['a permission bubble that is not a boolean', { ...DEFAULT, permissionBubble: 'off' }],
    ['statuses that are not a list', { resting: { statuses: 'active' } }],
    ['no resting form', {}],
    ['not an object', true],
  ])('refuses %s, answering the sender with the setting that stands', async (_, agentLabel) => {
    const other = await h.connectOffice();
    const before = h.received.length;
    const otherBefore = other.received.length;
    h.send({ type: 'setAgentLabel', agentLabel });

    const answer = await waitFor(() => labelUpdates(h.received, before)[0], 'the answer');
    expect(answer.agentLabel).toEqual(DEFAULT);
    expect(labelUpdates(other.received, otherBefore)).toEqual([]);
    const next = await h.connectOffice();
    expect(settingsOf(next.received).agentLabel).toEqual(DEFAULT);
  });

  it('refuses a read-only office, and tells it the setting that stands', async () => {
    const viewer = await h.connectOffice({ privileged: false });
    const before = viewer.received.length;
    h.send({ type: 'setAgentLabel', agentLabel: restingIn('active') }, viewer.socket);

    const answer = await waitFor(
      () => viewer.received.slice(before).find((m) => m.type === 'settingsLoaded'),
      'the snap-back',
    );
    expect(answer.agentLabel).toEqual(DEFAULT);
    const next = await h.connectOffice();
    expect(settingsOf(next.received).agentLabel).toEqual(DEFAULT);
  });
});

/** An office whose config.json still holds the retired flag. */
function seedAlwaysShowLabels(home: string, on: boolean): void {
  fs.mkdirSync(path.dirname(configPath(home)), { recursive: true });
  fs.writeFileSync(configPath(home), JSON.stringify({ standalone: { alwaysShowLabels: on } }));
}

describe('agent label setting: migrated from Always Show Labels on', () => {
  const h = useStandaloneOffice({
    name: 'pxl-agent-label-on',
    prepare: ({ home }) => seedAlwaysShowLabels(home, true),
  });

  it('rests in every status, as the flag drew labels', async () => {
    expect(settingsOf(h.received).agentLabel).toEqual(
      restingIn('active', 'permissionRequest', 'waitingForInput', 'done'),
    );
    expect(settingsOf(h.received)).not.toHaveProperty('alwaysShowLabels');

    // The next write keeps the migrated setting and drops the old flag.
    h.send({ type: 'setAgentLabel', agentLabel: restingIn('active') });
    await waitFor(() => labelUpdates(h.received)[0], 'the echo');
    const stored = storedStandalone(h.home);
    expect(stored.agentLabel).toEqual(restingIn('active'));
    expect(stored).not.toHaveProperty('alwaysShowLabels');
  });
});

describe('agent label setting: migrated from Always Show Labels off', () => {
  const h = useStandaloneOffice({
    name: 'pxl-agent-label-off',
    prepare: ({ home }) => seedAlwaysShowLabels(home, false),
  });

  it('rests in no status', () => {
    expect(settingsOf(h.received).agentLabel).toEqual(DEFAULT);
  });
});

describe('agent label setting: saved before the parts, size, opacity and permission bubble existed', () => {
  const h = useStandaloneOffice({
    name: 'pxl-agent-label-statuses-only',
    prepare: ({ home }) => {
      fs.mkdirSync(path.dirname(configPath(home)), { recursive: true });
      fs.writeFileSync(
        configPath(home),
        JSON.stringify({ standalone: { agentLabel: { resting: { statuses: ['done'] } } } }),
      );
    },
  });

  it('reads its statuses with the defaults for the rest', () => {
    expect(settingsOf(h.received).agentLabel).toEqual(restingIn('done'));
  });
});
