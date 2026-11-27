/**
 * The Permission mode over the composed standalone server's real wires: an
 * office on /ws chooses the mode, and every launch path — a launch from the
 * office, a resumed conversation, a launch by an agent through the Pixel
 * Office MCP — starts mock-claude in a real PTY with the flags of that mode.
 * Asserted from outside: the argv each mock-claude got, the messages offices
 * hear, and config.json.
 */

import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { normalizeProjectPath } from '../../core/src/normalizeProjectPath.js';
import {
  DEFAULT_PERMISSION_MODE,
  effectivePermissionMode,
  launchPermissions,
  offeredPermissionModes,
  type PermissionMode,
  permissionModeAmong,
} from '../../core/src/permissionMode.js';
import { claudeProvider } from '../src/providers/index.js';
import { type Json, useStandaloneOffice, waitFor } from './helpers/officeMcpHarness.js';

const RESUMED = '3c1e7b52-9d4a-4f6b-8e21-5a0b9c8d7e6f';
const SKIP_FLAG = '--dangerously-skip-permissions';
const MODE_FLAG = '--permission-mode';

/** A config.json written before the office boots. */
function writeConfig(home: string, config: Json): void {
  fs.mkdirSync(path.join(home, '.pixel-agents'), { recursive: true });
  fs.writeFileSync(path.join(home, '.pixel-agents', 'config.json'), JSON.stringify(config));
}

function readConfigFile(home: string): Json {
  return JSON.parse(
    fs.readFileSync(path.join(home, '.pixel-agents', 'config.json'), 'utf8'),
  ) as Json;
}

/** The flags a launch in `mode` must carry, and must not. */
function expectLaunchedIn(args: string[], mode: PermissionMode): void {
  if (mode === 'skip') expect(args).toContain(SKIP_FLAG);
  else expect(args).not.toContain(SKIP_FLAG);
  // Ask names Claude's ask mode: a session started with no mode named is in
  // auto (Claude Code v2.1.283 and later).
  if (mode === 'skip') expect(args).not.toContain(MODE_FLAG);
  else expect(args[args.indexOf(MODE_FLAG) + 1]).toBe(mode === 'auto' ? 'auto' : 'default');
}

describe('the permission mode (composed server, mock-claude in a PTY)', () => {
  const h = useStandaloneOffice({
    name: 'pxl-permission-mode',
    prepare: ({ home, workspace }) => {
      // A past conversation of `proj`, for the resume.
      const projectDir = path.join(home, '.claude', 'projects', normalizeProjectPath(workspace));
      fs.mkdirSync(projectDir, { recursive: true });
      fs.writeFileSync(
        path.join(projectDir, `${RESUMED}.jsonl`),
        `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } })}\n`,
      );
    },
    launch: true,
    grant: true,
  });

  const settings = (received: Json[]) => received.filter((m) => m.type === 'settingsLoaded').at(-1);

  async function choose(mode: PermissionMode): Promise<void> {
    const before = h.received.length;
    h.send({ type: 'setPermissionMode', mode });
    await waitFor(
      () =>
        h.received.slice(before).some((m) => m.type === 'permissionModeUpdated' && m.mode === mode),
      `the mode ${mode}`,
    );
  }

  function startOf(sessionId: string): string[] {
    const found = h.starts().find((s) => s.sessionId === sessionId);
    if (!found) throw new Error(`no start for ${sessionId}`);
    return found.args;
  }

  it('starts at auto, offering ask, auto and skip, and a launch with nothing stored runs in auto', async () => {
    expect(settings(h.received)).toMatchObject({
      permissionMode: 'auto',
      offeredPermissionModes: ['ask', 'auto', 'skip'],
    });
    const launched = await h.launchFromOffice();
    expectLaunchedIn(startOf(launched.sessionId), 'auto');
    h.send({ type: 'resumeConversation', sessionId: RESUMED, directoryPath: h.workspace });
    await waitFor(() => h.starts().find((s) => s.sessionId === RESUMED), 'the resume');
    expectLaunchedIn(startOf(RESUMED), 'auto');
  });

  for (const mode of ['ask', 'auto', 'skip'] as const) {
    it(`${mode}: a launch from the office, a resume and an MCP launch all run in it`, async () => {
      await choose(mode);

      const launched = await h.launchFromOffice();
      expectLaunchedIn(startOf(launched.sessionId), mode);

      h.send({ type: 'resumeConversation', sessionId: RESUMED, directoryPath: h.workspace });
      await waitFor(() => h.starts().find((s) => s.sessionId === RESUMED), 'the resume');
      const resumed = startOf(RESUMED);
      expect(resumed.slice(0, 2)).toEqual(['--resume', RESUMED]);
      expectLaunchedIn(resumed, mode);

      const client = await h.connectAs(launched);
      const reply = await h.callToolCaught(client, 'launch_agent', { directory: 'proj' });
      expect(reply.isError, reply.text).toBe(false);
      expectLaunchedIn(startOf(reply.value!.session_id as string), mode);
    });
  }

  // Claude Code's modes, by the least office mode each needs (claude.ts).
  const NEEDS: Record<string, PermissionMode> = {
    default: 'ask',
    dontAsk: 'ask',
    acceptEdits: 'auto',
    plan: 'ask',
    auto: 'auto',
    bypassPermissions: 'skip',
  };
  const ORDER: PermissionMode[] = ['ask', 'auto', 'skip'];

  for (const office of ORDER) {
    it(`${office}: an MCP launch may name a mode at or below it, never a looser one`, async () => {
      await choose(office);
      const caller = await h.launchAgent();
      for (const [mode, needs] of Object.entries(NEEDS)) {
        const before = h.starts().length;
        const reply = await h.callToolCaught(caller.client, 'launch_agent', {
          directory: 'proj',
          permission_mode: mode,
        });
        if (ORDER.indexOf(needs) > ORDER.indexOf(office)) {
          expect(reply.isError, mode).toBe(true);
          expect(reply.text).toContain(`${mode} needs the office's Permission mode at ${needs}`);
          expect(reply.text).toContain(`this office's Permission mode is ${office}`);
          expect(reply.text).toContain('Settings → Agents → Permission Mode');
          expect(h.starts().length).toBe(before);
          continue;
        }
        expect(reply.isError, `${mode}: ${reply.text}`).toBe(false);
        const args = startOf(reply.value!.session_id as string);
        if (mode === 'bypassPermissions') {
          expect(args).toContain(SKIP_FLAG);
          expect(args).not.toContain(MODE_FLAG);
        } else {
          expect(args[args.indexOf(MODE_FLAG) + 1]).toBe(mode);
          expect(args).not.toContain(SKIP_FLAG);
        }
      }
    });
  }

  it('is broadcast to every office, and a new office is told it on connect', async () => {
    const other = await h.connectOffice();
    await choose('auto');
    await waitFor(
      () => other.received.some((m) => m.type === 'permissionModeUpdated' && m.mode === 'auto'),
      'the other office to hear it',
    );
    const late = await h.connectOffice();
    expect(settings(late.received)).toMatchObject({ permissionMode: 'auto' });
  });

  it('is persisted per adapter, the old flag gone', async () => {
    await choose('skip');
    const config = readConfigFile(h.home);
    expect(config.standalone).toMatchObject({ permissionMode: 'skip' });
    expect(config.standalone).not.toHaveProperty('bypassPermissions');
  });

  it('a read-only office cannot change it, and is told the truth', async () => {
    const viewer = await h.connectOffice({ privileged: false });
    const before = viewer.received.length;
    h.send({ type: 'setPermissionMode', mode: 'skip' }, viewer.socket);
    await waitFor(
      () => viewer.received.slice(before).some((m) => m.type === 'settingsLoaded'),
      'the truth',
    );
    expect(settings(viewer.received)).toMatchObject({ permissionMode: 'auto' });
    expect(h.received.some((m) => m.type === 'permissionModeUpdated')).toBe(false);
    const launched = await h.launchFromOffice();
    expectLaunchedIn(startOf(launched.sessionId), 'auto');
  });

  it('a mode that is none of the three is ignored', async () => {
    h.send({ type: 'setPermissionMode', mode: 'bypassPermissions' });
    await choose('auto'); // the next accepted one is answered, the bad one was not
    expect(h.received.filter((m) => m.type === 'permissionModeUpdated').map((m) => m.mode)).toEqual(
      ['auto'],
    );
  });
});

describe('the permission mode migrated from Skip Permissions on', () => {
  const h = useStandaloneOffice({
    name: 'pxl-permission-migrate-on',
    prepare: ({ home }) => writeConfig(home, { standalone: { bypassPermissions: true } }),
    launch: true,
  });

  it('starts at skip, and launches skip permission prompts', async () => {
    expect(h.received.find((m) => m.type === 'settingsLoaded')).toMatchObject({
      permissionMode: 'skip',
    });
    const launched = await h.launchFromOffice();
    expectLaunchedIn(h.starts().find((s) => s.sessionId === launched.sessionId)!.args, 'skip');
  });

  it('is written as the mode at the next write, the flag dropped', async () => {
    h.send({ type: 'setSoundEnabled', enabled: false });
    await waitFor(
      () => (readConfigFile(h.home).standalone as Json | undefined)?.soundEnabled === false,
      'the write',
    );
    const standalone = readConfigFile(h.home).standalone as Json;
    expect(standalone.permissionMode).toBe('skip');
    expect(standalone).not.toHaveProperty('bypassPermissions');
  });
});

describe('the permission mode migrated from Skip Permissions off', () => {
  const h = useStandaloneOffice({
    name: 'pxl-permission-migrate-off',
    prepare: ({ home }) => writeConfig(home, { standalone: { bypassPermissions: false } }),
    launch: true,
  });

  it('starts at the default, auto', async () => {
    expect(h.received.find((m) => m.type === 'settingsLoaded')).toMatchObject({
      permissionMode: 'auto',
    });
    const launched = await h.launchFromOffice();
    expectLaunchedIn(h.starts().find((s) => s.sessionId === launched.sessionId)!.args, 'auto');
  });
});

describe('the permission mode with a CLI that declares no auto mode', () => {
  const noAuto = { ...claudeProvider, autoPermissionMode: undefined };
  const h = useStandaloneOffice({
    name: 'pxl-permission-noauto',
    // A mode saved while another CLI launched here.
    prepare: ({ home }) => writeConfig(home, { standalone: { permissionMode: 'auto' } }),
    launch: true,
    grant: true,
    provider: noAuto,
  });

  it('is offered ask and skip only', () => {
    expect(offeredPermissionModes(noAuto)).toEqual(['ask', 'skip']);
    expect(offeredPermissionModes({})).toEqual(['ask']);
  });

  it('runs the default, auto, as ask, and Settings shows ask chosen', () => {
    expect(DEFAULT_PERMISSION_MODE).toBe('auto');
    expect(effectivePermissionMode(noAuto, DEFAULT_PERMISSION_MODE)).toBe('ask');
    // The row's choice, from the offered list the office is sent.
    expect(permissionModeAmong(offeredPermissionModes(noAuto), DEFAULT_PERMISSION_MODE)).toBe(
      'ask',
    );
    expect(permissionModeAmong(['ask', 'auto', 'skip'], 'auto')).toBe('auto');
  });

  it('launches a saved auto as ask', async () => {
    expect(launchPermissions(noAuto, 'auto')).toEqual({
      bypassPermissions: false,
      permissionMode: 'default',
    });
    // A provider that names no ask mode adds nothing.
    expect(launchPermissions({}, 'ask')).toEqual({
      bypassPermissions: false,
      permissionMode: undefined,
    });
    const caller = await h.launchAgent();
    const reply = await h.callToolCaught(caller.client, 'launch_agent', { directory: 'proj' });
    expect(reply.isError, reply.text).toBe(false);
    const args = h.starts().find((s) => s.sessionId === reply.value!.session_id)!.args;
    expectLaunchedIn(args, 'ask');
  });
});
