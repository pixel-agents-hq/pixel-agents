/**
 * The Pixel Office MCP's tool groups (docs/adr/0010) through the composed
 * standalone server: Settings' messages over /ws, an agent launched from the
 * office talking to /mcp with its own token. Asserted from outside: what the
 * agent's tool list holds, what a call answers, what the office is told, and
 * what config.json keeps.
 */

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { type Json, useStandaloneOffice, waitFor } from './helpers/officeMcpHarness.js';

/** Every group a standalone office with launch, close and PC shells offers. */
const GROUPS = ['layout', 'characters', 'agents', 'directories', 'shells', 'help'];

describe('Pixel Office MCP tool groups (composed server, mock-claude launches)', () => {
  const h = useStandaloneOffice({ name: 'pxl-tool-groups', launch: true, close: true });

  const configFile = () => path.join(h.home, '.pixel-agents', 'config.json');
  const config = (): Json => JSON.parse(fs.readFileSync(configFile(), 'utf8')) as Json;

  async function offered(client: Client): Promise<string[]> {
    return (await client.listTools()).tools.map((t) => t.name);
  }

  const lastStatus = (received: Json[] = h.received): Json =>
    received.filter((m) => m.type === 'officeMcpStatus').at(-1)!;
  const groupOf = (status: Json, id: string): Json =>
    (status.toolGroups as Json[]).find((g) => g.id === id)!;

  async function agent(): Promise<Client> {
    await h.answer('allow');
    return (await h.launchAgent()).client;
  }

  it('tells a privileged office each group, every one full until set, with its tools', async () => {
    await h.answer('allow');
    const status = lastStatus();
    expect(status).not.toHaveProperty('readOnly');
    expect((status.toolGroups as Json[]).map((g) => g.id)).toEqual(GROUPS);
    expect((status.toolGroups as Json[]).every((g) => g.level === 'full')).toBe(true);
    const layout = groupOf(status, 'layout');
    expect(layout).toMatchObject({ title: 'Layout' });
    expect(typeof layout.description).toBe('string');
    expect(layout.tools).toEqual([
      { name: 'get_layout', title: expect.any(String), changes: false, on: true },
      { name: 'list_catalog', title: expect.any(String), changes: false, on: true },
      { name: 'edit_layout', title: expect.any(String), changes: true, on: true },
      { name: 'undo_layout_edit', title: expect.any(String), changes: true, on: true },
    ]);
    expect(groupOf(status, 'agents').tools.map((t: Json) => t.name)).toEqual([
      'list_agents',
      'read_agent_terminal',
      'send_message',
      'visit',
      'launch_agent',
      'close_agent',
    ]);
    // tutorial is no setting: in no group.
    const named = (status.toolGroups as Json[]).flatMap((g) => g.tools.map((t: Json) => t.name));
    expect(named).not.toContain('tutorial');
    expect(named).toHaveLength(22);
  });

  it('read-only offers a group’s reading tools alone, and a call to one that is off is refused naming Settings', async () => {
    const client = await agent();
    expect(await offered(client)).toEqual(expect.arrayContaining(['get_layout', 'edit_layout']));

    await h.setToolGroup('layout', 'readOnly');
    // The same agent, its next request: no relaunch.
    const tools = await offered(client);
    expect(tools).toContain('get_layout');
    expect(tools).toContain('list_catalog');
    expect(tools).not.toContain('edit_layout');
    expect(tools).not.toContain('undo_layout_edit');
    // Other groups are untouched.
    expect(tools).toContain('launch_agent');
    expect(groupOf(lastStatus(), 'layout').tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'get_layout', on: true }),
        expect.objectContaining({ name: 'edit_layout', on: false }),
      ]),
    );

    // An agent still holding the older list calls it by name.
    const refused = await h.callTool(client, 'edit_layout', { ops: [] });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('edit_layout is turned off in Pixel Agents settings');
    expect(refused.text).toContain('Settings → Pixel Office MCP → Layout');
    expect(refused.text).not.toMatch(/not found/i);
    expect((await h.callTool(client, 'list_catalog', {})).isError).toBe(false);
  });

  it('off offers none of a group’s tools; full brings them back at once', async () => {
    const client = await agent();
    await h.setToolGroup('agents', 'off');
    const tools = await offered(client);
    for (const name of ['list_agents', 'read_agent_terminal', 'send_message', 'launch_agent']) {
      expect(tools).not.toContain(name);
    }
    expect(tools).toContain('get_layout');
    const refused = await h.callTool(client, 'list_agents', {});
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('Settings → Pixel Office MCP → Agents');

    await h.setToolGroup('agents', 'full');
    expect(await offered(client)).toEqual(
      expect.arrayContaining(['list_agents', 'launch_agent', 'close_agent']),
    );
    expect((await h.listAgents(client)).length).toBe(1);
  });

  it('Set all puts every group at one level; tutorial is offered at every setting', async () => {
    const client = await agent();
    await h.setToolGroup('all', 'readOnly');
    const status = lastStatus();
    expect((status.toolGroups as Json[]).every((g) => g.level === 'readOnly')).toBe(true);
    const readOnly = await offered(client);
    expect(readOnly).toContain('tutorial');
    expect(readOnly).toContain('list_agents');
    for (const name of [
      'edit_layout',
      'edit_characters',
      'launch_agent',
      'open_pc_shell',
      'edit_directories',
    ]) {
      expect(readOnly).not.toContain(name);
    }

    await h.setToolGroup('all', 'off');
    expect(await offered(client)).toEqual(['tutorial']);
    expect((await h.callTool(client, 'tutorial', {})).isError).toBe(false);

    await h.setToolGroup('all', 'full');
    expect(await offered(client)).toHaveLength(23);
  });

  it('every privileged office hears each change; an unprivileged one is told nothing and refused', async () => {
    await h.answer('allow');
    const other = await h.connectOffice();
    const spectator = await h.connectOffice({ privileged: false });

    await h.setToolGroup('characters', 'off');
    await waitFor(
      () => groupOf(lastStatus(other.received), 'characters')?.level === 'off',
      'the other office to hear it',
    );

    spectator.socket.send(
      JSON.stringify({ type: 'setOfficeMcpToolGroup', group: 'characters', level: 'full' }),
    );
    spectator.socket.send(JSON.stringify({ type: 'setAllOfficeMcpToolGroups', level: 'full' }));
    await new Promise((r) => setTimeout(r, 300));
    expect(spectator.received.some((m) => String(m.type).startsWith('officeMcp'))).toBe(false);
    expect(config().officeMcpTools.levels.characters).toBe('off');
    other.socket.close();
    spectator.socket.close();
  });

  it('turning the MCP off and on, or allowing it again from a replayed Intro, keeps the levels', async () => {
    await h.answer('allow');
    await h.setToolGroup('directories', 'off');
    h.send({ type: 'setOfficeMcpEnabled', enabled: false });
    await waitFor(() => lastStatus().consent === 'declined', 'off');
    h.send({ type: 'setOfficeMcpEnabled', enabled: true });
    await waitFor(() => lastStatus().consent === 'granted', 'on');
    expect(groupOf(lastStatus(), 'directories').level).toBe('off');

    h.send({ type: 'replayIntro' });
    await h.answer('allow');
    expect(groupOf(lastStatus(), 'directories').level).toBe('off');
    expect(groupOf(lastStatus(), 'layout').level).toBe('full');
  });
});

describe('Pixel Office MCP tool groups: an office that had the read-only switch on', () => {
  const h = useStandaloneOffice({
    name: 'pxl-tool-groups-ro',
    prepare: ({ home }) => {
      fs.mkdirSync(path.join(home, '.pixel-agents'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.pixel-agents', 'config.json'),
        JSON.stringify({ officeMcpConsent: 'granted', officeMcpReadOnly: true }),
      );
    },
  });

  it('gets every group at read-only, and the old switch is gone once settings are written', async () => {
    const status = await waitFor(
      () => h.received.find((m) => m.type === 'officeMcpStatus'),
      'the status',
    );
    expect((status.toolGroups as Json[]).every((g) => g.level === 'readOnly')).toBe(true);
    const { client } = await h.launchAgent();
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toContain('list_agents');
    expect(tools).not.toContain('edit_layout');

    await h.setToolGroup('help', 'off');
    const written = JSON.parse(
      fs.readFileSync(path.join(h.home, '.pixel-agents', 'config.json'), 'utf8'),
    ) as Json;
    expect(written).not.toHaveProperty('officeMcpReadOnly');
    expect(written.officeMcpTools.levels).toMatchObject({ layout: 'readOnly', help: 'off' });
  });
});

describe('Pixel Office MCP tool groups: an office that had the read-only switch off', () => {
  const h = useStandaloneOffice({
    name: 'pxl-tool-groups-rw',
    prepare: ({ home }) => {
      fs.mkdirSync(path.join(home, '.pixel-agents'), { recursive: true });
      fs.writeFileSync(
        path.join(home, '.pixel-agents', 'config.json'),
        JSON.stringify({ officeMcpConsent: 'granted', officeMcpReadOnly: false }),
      );
    },
  });

  it('gets every group at full', async () => {
    const status = await waitFor(
      () => h.received.find((m) => m.type === 'officeMcpStatus'),
      'the status',
    );
    expect((status.toolGroups as Json[]).every((g) => g.level === 'full')).toBe(true);
  });
});
