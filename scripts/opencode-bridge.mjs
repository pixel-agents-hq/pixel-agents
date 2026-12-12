#!/usr/bin/env node
/**
 * OpenCode bridge: shows every OpenCode agent session as its own Pixel Agents character.
 *
 * Reads OpenCode's session database READ-ONLY (nothing is written to OpenCode or its
 * config) and forwards what it sees to the running Pixel Agents server as the hook
 * events the server already understands (POST /api/hooks/claude). One OpenCode
 * session = one Agent = one character, sub-agent sessions included.
 *
 *   node scripts/opencode-bridge.mjs
 *
 * Env: OPENCODE_DB (default ~/.local/share/opencode/opencode.db),
 *      PIXEL_AGENTS_BRIDGE_DEBUG=1 to log each event.
 * Needs Node >= 22.13 (node:sqlite).
 */
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DB_PATH =
  process.env.OPENCODE_DB ?? path.join(os.homedir(), '.local/share/opencode/opencode.db');
const HOME_DIR = path.join(os.homedir(), '.pixel-agents');
const POLL_MS = 1000;
const ACTIVE_MS = 10 * 60 * 1000; // a session untouched this long leaves the office
const DEBUG = process.env.PIXEL_AGENTS_BRIDGE_DEBUG === '1';

// OpenCode tool name -> the name the office already animates (reading vs typing).
const TOOL_NAMES = {
  read: 'Read',
  grep: 'Grep',
  glob: 'Glob',
  list: 'Glob',
  webfetch: 'WebFetch',
  edit: 'Edit',
  write: 'Write',
  patch: 'Edit',
  shell: 'Bash',
  bash: 'Bash',
};
const toolName = (n) => TOOL_NAMES[String(n).toLowerCase()] ?? 'Bash';

/** Live servers: registry entries whose pid is alive, else the legacy server.json. */
function liveServers() {
  const out = [];
  const dir = path.join(HOME_DIR, 'servers');
  try {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        process.kill(s.pid, 0);
        out.push(s);
      } catch {
        /* stale or malformed entry */
      }
    }
  } catch {
    /* no registry */
  }
  if (out.length) return out;
  try {
    return [JSON.parse(fs.readFileSync(path.join(HOME_DIR, 'server.json'), 'utf8'))];
  } catch {
    return [];
  }
}

function post(server, body) {
  return new Promise((resolve) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: server.port,
        path: '/api/hooks/claude',
        method: 'POST',
        timeout: 2000,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          Authorization: `Bearer ${server.token}`,
        },
      },
      (res) => {
        res.resume();
        resolve();
      },
    );
    req.on('error', resolve);
    req.on('timeout', () => {
      req.destroy();
      resolve();
    });
    req.end(data);
  });
}

async function send(event) {
  if (DEBUG)
    console.log(
      new Date().toISOString(),
      event.hook_event_name,
      event.session_id.slice(-8),
      event.tool_name ?? '',
    );
  await Promise.all(liveServers().map((s) => post(s, event)));
}

const sessions = new Map(); // id -> { busy, tools: Map<callId, 'running'|'done'> }

function toolEntries(db, sessionId) {
  const rows = db
    .prepare(
      "SELECT data FROM session_message WHERE session_id = ? AND type = 'assistant' ORDER BY seq DESC LIMIT 3",
    )
    .all(sessionId);
  const out = [];
  for (const { data } of rows) {
    let j;
    try {
      j = JSON.parse(data);
    } catch {
      continue;
    }
    for (const it of j.content ?? []) {
      if (it?.type === 'tool' && it.id)
        out.push({ id: it.id, name: it.name, status: it.state?.status, input: it.state?.input });
    }
  }
  return out;
}

async function tick(db) {
  const now = Date.now();
  const rows = db
    .prepare(
      `SELECT id, agent, directory, time_busy, time_idle, time_updated FROM session_v2
       WHERE time_archived IS NULL AND time_updated > ? ORDER BY time_created`,
    )
    .all(now - ACTIVE_MS);
  const seen = new Set();

  for (const r of rows) {
    seen.add(r.id);
    let st = sessions.get(r.id);
    if (!st) {
      st = { busy: false, tools: new Map() };
      sessions.set(r.id, st);
      await send({
        hook_event_name: 'SessionStart',
        session_id: r.id,
        cwd: r.directory,
        source: 'startup',
        agent_name: r.agent ?? 'agent',
      });
    }
    const busy = r.time_busy !== null && (r.time_idle === null || r.time_busy > r.time_idle);

    for (const t of toolEntries(db, r.id).reverse()) {
      const prev = st.tools.get(t.id);
      const finished = t.status === 'completed' || t.status === 'error';
      if (!prev) {
        st.tools.set(t.id, 'running');
        await send({
          hook_event_name: 'PreToolUse',
          session_id: r.id,
          cwd: r.directory,
          tool_name: toolName(t.name),
          tool_input: t.input ?? {},
        });
      }
      if (finished && st.tools.get(t.id) === 'running') {
        st.tools.set(t.id, 'done');
        await send({ hook_event_name: 'PostToolUse', session_id: r.id, cwd: r.directory });
      }
    }
    if (st.busy && !busy)
      await send({ hook_event_name: 'Stop', session_id: r.id, cwd: r.directory });
    st.busy = busy;
  }

  for (const id of [...sessions.keys()]) {
    if (!seen.has(id)) {
      sessions.delete(id);
      await send({ hook_event_name: 'SessionEnd', session_id: id, reason: 'other' });
    }
  }
}

if (!fs.existsSync(DB_PATH)) {
  console.error(`OpenCode database not found: ${DB_PATH}`);
  process.exit(1);
}
const db = new DatabaseSync(DB_PATH, { readOnly: true });
console.log(`[opencode-bridge] reading ${DB_PATH} (read-only)`);
let running = false;
setInterval(async () => {
  if (running) return;
  running = true;
  try {
    await tick(db);
  } catch (e) {
    if (DEBUG) console.error(e);
  } finally {
    running = false;
  }
}, POLL_MS);
