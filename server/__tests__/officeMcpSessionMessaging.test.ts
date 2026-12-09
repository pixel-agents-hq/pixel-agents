/**
 * Text the office does not type, through the Pixel Office MCP's main seam (a
 * composed standalone server, mock-claude in real PTYs, as in
 * officeMcpMessaging.test.ts): list_agents names each agent's session as its
 * CLI's own session messaging addresses it, and send_message hands text for
 * an agent with no terminal of this office back to its sender with that
 * address; one with a terminal is typed into, mid-turn or not. The CLI's session records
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

  it('an agent with a terminal is typed into even mid-turn and with a session name, and shown with the text', async () => {
    const a = await launch();
    const b = await launch();
    await settled(a.client, b.id);
    recorded(a, 'workspace-a1');
    recorded(b, 'workspace-b1');
    midTurn(b);

    const [result] = await sendMessage(a.client, {
      to: [b.id],
      text: 'the build is red',
      gist: 'Build is red',
    });
    expect(result).toEqual({ agent_id: b.id, delivered: true });
    await waitFor(() => typed(b).length >= 2, 'the paste and its Enter');

    await waitFor(() => shows().length > 0, 'the show');
    expect(shows()).toEqual([
      {
        type: 'agentMessageShow',
        fromId: a.id,
        toIds: [b.id],
        gist: 'Build is red',
        text: 'the build is red',
      },
    ]);

    // Keys go to the terminal too, mid-turn or not, and are shown with their gist alone.
    const [keys] = await sendMessage(a.client, {
      to: [b.id],
      keys: ['escape'],
      gist: 'Stopped it',
    });
    expect(keys).toEqual({ agent_id: b.id, delivered: true });
    await waitFor(() => shows().length > 1, 'the second show');
    expect(shows()[1]).toEqual({
      type: 'agentMessageShow',
      fromId: a.id,
      toIds: [b.id],
      gist: 'Stopped it',
    });
  });

  it('several recipients: typed, handed back and refused each on its own; only the typed one is shown', async () => {
    const a = await launch();
    const b = await launch();
    recorded(a, 'workspace-a1');
    recorded(b, 'workspace-b1');
    await settled(a.client, b.id);
    idle(b);
    const base = { projectDir: h.workspace, jsonlFile: path.join(h.workspace, 'x.jsonl') };
    // c: adopted, with an inbox; d: headless, with none.
    h.store.set(
      900,
      createAgentState({ ...base, id: 900, sessionId: 'c-session', isExternal: true }),
    );
    h.store.set(
      901,
      createAgentState({ ...base, id: 901, sessionId: 'd-session', isExternal: false }),
    );
    sessionRecord(process.pid, 'c-session', 'workspace-c1');

    const results = await sendMessage(a.client, {
      to: [b.id, 900, 901],
      text: 'stand-up in five',
      gist: 'Stand-up in five',
    });
    expect(results[0]).toEqual({ agent_id: b.id, delivered: true });
    expect(results[1]).toMatchObject({
      agent_id: 900,
      delivered: false,
      send_with: 'SendMessage',
      session_name: 'workspace-c1',
      message_tag: `[From ${characterName(a.id)}, agent ${a.id}] `,
    });
    // The address stays in its own field: the sentence names the tool, never a session.
    expect(String(results[1].reason)).toContain("your own SendMessage tool, to this result's");
    expect(String(results[1].reason)).not.toContain('workspace-c1');
    expect(results[2]).toMatchObject({ agent_id: 901, delivered: false });
    expect(String(results[2].reason)).toMatch(/headless/);
    expect(results[2].send_with).toBeUndefined();

    await waitFor(() => shows().length > 0, 'the show');
    await new Promise((r) => setTimeout(r, 200));
    expect(shows()).toEqual([
      {
        type: 'agentMessageShow',
        fromId: a.id,
        toIds: [b.id],
        gist: 'Stand-up in five',
        text: 'stand-up in five',
      },
    ]);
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
    const [inline] = await sendMessage(lead.client, { to: [901], text: 'hi' });
    expect(String(inline.reason)).toMatch(/message its lead/);
    expect(inline.send_with).toBeUndefined();
    const [own] = await sendMessage(lead.client, { to: [903], text: 'hi' });
    expect(own).toMatchObject({ send_with: 'SendMessage', session_name: 'workspace-mate' });
  });

  it('an adopted agent with a session name: text is handed back and not shown, keys are refused', async () => {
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

    const [text] = await sendMessage(a.client, { to: [adoptedId], text: 'hi' });
    expect(text).toMatchObject({
      agent_id: adoptedId,
      delivered: false,
      send_with: 'SendMessage',
      session_name: 'elsewhere-7',
    });
    expect(String(text.reason)).toMatch(/adopted/);
    // Shown only once its sender sends it (read off its transcript), never here.
    await new Promise((r) => setTimeout(r, 300));
    expect(shows()).toEqual([]);

    const [keys] = await sendMessage(a.client, { to: [adoptedId], keys: ['enter'] });
    expect(keys).toMatchObject({ agent_id: adoptedId, delivered: false });
    expect(String(keys.reason)).toMatch(/Leave the message to the user/);
    expect(keys.send_with).toBeUndefined();

    // A recipient with an inbox is not enough: the sender's CLI must have the tool.
    fs.rmSync(
      path.join(h.home, '.claude', 'sessions', `${String(h.ptyManager.get(a.id)!.pid)}.json`),
    );
    const [noTool] = await sendMessage(a.client, { to: [adoptedId], text: 'hi' });
    expect(String(noTool.reason)).toMatch(/Leave the message to the user/);
    expect(noTool.send_with).toBeUndefined();
  });
});
