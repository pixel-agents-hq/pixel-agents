/**
 * Text the office does not type, through the Pixel Office MCP's main seam (a
 * composed standalone server, mock-claude in real PTYs, as in
 * officeMcpMessaging.test.ts): list_agents names each agent's session as its
 * CLI's own session messaging addresses it, and send_message hands text for
 * an agent that is mid-turn, or one with no terminal of this office, back to
 * its sender with that address instead of typing it. The CLI's session records
 * are written here as Claude Code writes them (`~/.claude/sessions/<pid>.json`).
 */

import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { createAgentState } from '../src/agentState.js';
import { getCharacterProfiles } from '../src/characterProfilesStore.js';
import { type Launched, useStandaloneOffice, waitFor } from './helpers/officeMcpHarness.js';

describe('Session messaging (composed server, mock-claude in a PTY)', () => {
  const h = useStandaloneOffice({
    name: 'pxl-office-session-msg',
    // The mock reads its terminal like Claude Code's TUI and records what is typed.
    env: { PIXEL_AGENTS_MOCK_STDIN: 'record' },
    grant: true,
  });
  const { sendMessage, settled, listAgents } = h;

  const launch = () => h.launchAgent({ clientName: (id) => `agent-${id}` });
  const typed = (agent: Launched) => h.typedInto(agent.sessionId);
  const shows = () => h.received.filter((m) => m.type === 'agentMessageShow');
  const characterName = (id: number) => getCharacterProfiles()[h.store.get(id)!.palette!].name!;

  /** The record a running Claude Code keeps of itself, for the session `sessionId`. */
  function sessionRecord(pid: number, sessionId: string, name: string): void {
    const dir = path.join(h.home, '.claude', 'sessions');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${String(pid)}.json`),
      JSON.stringify({
        pid,
        sessionId,
        name,
        messagingSocketPath: `/tmp/cc-socks/${String(pid)}.sock`,
        updatedAt: Date.now(),
      }),
    );
  }
  /** An agent of the office as its CLI records it: under its terminal's process. */
  const recorded = (agent: Launched, name: string) =>
    sessionRecord(h.ptyManager.get(agent.id)!.pid, agent.sessionId, name);
  const midTurn = (agent: Launched) => h.store.setAgentStatus(agent.id, { active: true });
  const idle = (agent: Launched) =>
    h.store.setAgentStatus(agent.id, { active: false, awaitingInput: false });

  it("list_agents gives each agent's session name, null where its CLI records none", async () => {
    const a = await launch();
    const b = await launch();
    recorded(b, 'workspace-b1');

    const agents = await listAgents(a.client);
    expect(agents.find((agent) => agent.id === b.id)!.session_name).toBe('workspace-b1');
    expect(agents.find((agent) => agent.id === a.id)!.session_name).toBeNull();
  });

  it('text for an agent that is mid-turn is handed back with its session name, typed nowhere, and shown', async () => {
    const a = await launch();
    const b = await launch();
    await settled(a.client, b.id);
    recorded(a, 'workspace-a1');
    recorded(b, 'workspace-b1');
    midTurn(b);

    // No screen token: a busy screen never keeps one.
    const [result] = await sendMessage(a.client, {
      to: [b.id],
      text: 'the build is red',
      gist: 'Build is red',
      screen_tokens: {},
    });
    expect(result).toMatchObject({
      agent_id: b.id,
      delivered: false,
      send_with: 'SendMessage',
      session_name: 'workspace-b1',
      message_tag: `[From ${characterName(a.id)}, agent ${a.id}] `,
    });
    expect(String(result.reason)).toMatch(/mid-turn/);
    // The address stays in its own field: the sentence names the tool, never a session.
    expect(String(result.reason)).toContain("your own SendMessage tool, to this result's");
    expect(String(result.reason)).not.toContain('workspace-b1');
    expect(result.screen).toBeUndefined();

    await waitFor(() => shows().length > 0, 'the show');
    expect(shows()).toEqual([
      { type: 'agentMessageShow', fromId: a.id, toIds: [b.id], gist: 'Build is red' },
    ]);
    await new Promise((r) => setTimeout(r, 400));
    expect(typed(b)).toEqual([]);
  });

  it('an idle agent is typed into as before, and keys always go to the terminal', async () => {
    const a = await launch();
    const b = await launch();
    recorded(a, 'workspace-a1');
    recorded(b, 'workspace-b1');
    const { token } = await settled(a.client, b.id);

    idle(b);
    const [typedIn] = await sendMessage(a.client, {
      to: [b.id],
      text: 'hello',
      screen_tokens: { [b.id]: token },
    });
    expect(typedIn).toEqual({ agent_id: b.id, delivered: true });
    await waitFor(() => typed(b).length >= 2, 'the paste and its Enter');

    // Keys answer what is on the screen: mid-turn or not, they need its token.
    midTurn(b);
    const [keys] = await sendMessage(a.client, { to: [b.id], keys: ['escape'], screen_tokens: {} });
    expect(keys).toMatchObject({ agent_id: b.id, delivered: false });
    expect(String(keys.reason)).toMatch(/No screen token/);
    expect(keys.send_with).toBeUndefined();
  });

  it('with no session name on either side, a mid-turn agent is checked by its screen token as before', async () => {
    const a = await launch();
    const b = await launch();
    const c = await launch();
    await settled(a.client, b.id);
    await settled(a.client, c.id);
    // b has an inbox but its sender's CLI has no session messaging; c has none.
    recorded(b, 'workspace-b1');
    midTurn(b);
    midTurn(c);

    const results = await sendMessage(a.client, {
      to: [b.id, c.id],
      text: 'hi',
      screen_tokens: {},
    });
    for (const result of results) {
      expect(result).toMatchObject({ delivered: false });
      expect(String(result.reason)).toMatch(/No screen token/);
      // Told why a token will not hold, with the screen and token as before.
      expect(String(result.reason)).toMatch(/mid-turn/);
      expect(result.screen_token).toEqual(expect.any(String));
      expect(result.send_with).toBeUndefined();
    }
    await new Promise((r) => setTimeout(r, 300));
    expect(shows()).toEqual([]);
  });

  it('several recipients: typed, handed back and refused each on its own; the show visits the first two', async () => {
    const a = await launch();
    const b = await launch();
    const c = await launch();
    const d = await launch();
    for (const [agent, name] of [
      [a, 'workspace-a1'],
      [b, 'workspace-b1'],
      [c, 'workspace-c1'],
      [d, 'workspace-d1'],
    ] as const) {
      recorded(agent, name);
    }
    const { token } = await settled(a.client, b.id);
    await settled(a.client, c.id);
    await settled(a.client, d.id);
    idle(b);
    midTurn(c);
    idle(d);

    const results = await sendMessage(a.client, {
      to: [b.id, c.id, d.id],
      text: 'stand-up in five',
      gist: 'Stand-up in five',
      screen_tokens: { [b.id]: token, [d.id]: '0000000000000000' },
    });
    expect(results[0]).toEqual({ agent_id: b.id, delivered: true });
    expect(results[1]).toMatchObject({
      agent_id: c.id,
      delivered: false,
      send_with: 'SendMessage',
    });
    expect(results[2]).toMatchObject({ agent_id: d.id, delivered: false });
    expect(String(results[2].reason)).toMatch(/changed since you read it/);
    expect(results[2].send_with).toBeUndefined();

    await waitFor(() => shows().length > 0, 'the show');
    expect(shows()).toEqual([
      {
        type: 'agentMessageShow',
        fromId: a.id,
        toIds: [b.id, c.id],
        gist: 'Stand-up in five',
      },
    ]);
  });

  it('only a mid-turn agent is handed back: one with a prompt open is checked by its token', async () => {
    const a = await launch();
    const b = await launch();
    const c = await launch();
    recorded(a, 'workspace-a1');
    recorded(b, 'workspace-b1');
    recorded(c, 'workspace-c1');
    await settled(a.client, b.id);
    await settled(a.client, c.id);
    // b waits on its user; c shows a permission prompt over a running turn.
    h.store.setAgentStatus(b.id, { active: false, awaitingInput: true });
    midTurn(c);
    h.store.get(c.id)!.permissionSent = true;

    const results = await sendMessage(a.client, {
      to: [b.id, c.id],
      text: 'yes',
      screen_tokens: {},
    });
    for (const result of results) {
      expect(result).toMatchObject({ delivered: false });
      expect(String(result.reason)).toMatch(/No screen token/);
      expect(String(result.reason)).not.toMatch(/mid-turn/);
      expect(result.send_with).toBeUndefined();
    }
  });

  it("a Teammate inside its Lead's session has no session name of its own; one with its own session does", async () => {
    const lead = await launch();
    recorded(lead, 'workspace-lead');
    const state = (id: number, fields: Parameters<typeof createAgentState>[0]) =>
      h.store.set(id, createAgentState(fields));
    const base = {
      projectDir: h.workspace,
      jsonlFile: path.join(h.workspace, 't.jsonl'),
      isExternal: false,
    };
    // An inline Teammate and a background-spawn child carry their Lead's session id.
    state(901, { ...base, id: 901, sessionId: lead.sessionId, leadAgentId: lead.id });
    state(902, { ...base, id: 902, sessionId: lead.sessionId, spawnToolUseId: 'toolu_1' });
    // A Teammate in a session of its own, and one whose Lead is not in the office.
    state(903, { ...base, id: 903, sessionId: 'own-session', leadAgentId: lead.id });
    state(904, { ...base, id: 904, sessionId: 'orphan-session', leadAgentId: 4242 });
    sessionRecord(process.pid, 'own-session', 'workspace-mate');
    sessionRecord(process.ppid, 'orphan-session', 'workspace-orphan');

    const agents = await listAgents(lead.client);
    const nameOf = (id: number) => agents.find((agent) => agent.id === id)!.session_name;
    expect(nameOf(lead.id)).toBe('workspace-lead');
    expect(nameOf(901)).toBeNull();
    expect(nameOf(902)).toBeNull();
    expect(nameOf(903)).toBe('workspace-mate');
    expect(nameOf(904)).toBeNull();

    // Text for the Teammate that shares the session goes to its Lead, as before.
    const [inline] = await sendMessage(lead.client, { to: [901], text: 'hi', screen_tokens: {} });
    expect(String(inline.reason)).toMatch(/message its lead/);
    expect(inline.send_with).toBeUndefined();
    const [own] = await sendMessage(lead.client, { to: [903], text: 'hi', screen_tokens: {} });
    expect(own).toMatchObject({ send_with: 'SendMessage', session_name: 'workspace-mate' });
  });

  it('an adopted agent with a session name: text is handed back, keys are refused', async () => {
    const a = await launch();
    recorded(a, 'workspace-a1');
    const adoptedId = 900;
    h.store.set(
      adoptedId,
      createAgentState({
        id: adoptedId,
        sessionId: 'adopted-session',
        projectDir: h.workspace,
        jsonlFile: path.join(h.workspace, 'adopted.jsonl'),
        isExternal: true,
      }),
    );
    sessionRecord(process.pid, 'adopted-session', 'elsewhere-7');

    const [text] = await sendMessage(a.client, {
      to: [adoptedId],
      text: 'hi',
      screen_tokens: {},
    });
    expect(text).toMatchObject({
      agent_id: adoptedId,
      delivered: false,
      send_with: 'SendMessage',
      session_name: 'elsewhere-7',
    });
    expect(String(text.reason)).toMatch(/adopted/);

    const [keys] = await sendMessage(a.client, {
      to: [adoptedId],
      keys: ['enter'],
      screen_tokens: {},
    });
    expect(keys).toMatchObject({ agent_id: adoptedId, delivered: false });
    expect(String(keys.reason)).toMatch(/Leave the message to the user/);
    expect(keys.send_with).toBeUndefined();

    // A recipient with an inbox is not enough: the sender's CLI must have the tool.
    fs.rmSync(
      path.join(h.home, '.claude', 'sessions', `${String(h.ptyManager.get(a.id)!.pid)}.json`),
    );
    const [noTool] = await sendMessage(a.client, {
      to: [adoptedId],
      text: 'hi',
      screen_tokens: {},
    });
    expect(String(noTool.reason)).toMatch(/Leave the message to the user/);
    expect(noTool.send_with).toBeUndefined();
  });
});
