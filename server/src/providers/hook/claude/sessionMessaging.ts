/**
 * Claude Code's messaging between its running sessions, as far as the office
 * needs it: the name another session gives SendMessage to reach one.
 *
 * Every running Claude Code keeps a record of itself in
 * `~/.claude/sessions/<pid>.json` (its session id, the name its peers list it
 * under, the socket its inbox listens on). The office only READS the name: the
 * inbox itself is the CLI's own (a private socket and protocol), so a message
 * is always sent by an agent's SendMessage, never by the office.
 *
 * The record's format is the CLI's and may change: anything unexpected reads
 * as "no address", and the office falls back to typing into the terminal.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isRecord } from '../../../../../core/src/isRecord.js';
import type { HookProvider } from '../../../../../core/src/provider.js';
import {
  CLAUDE_SEND_MESSAGE_NOTE,
  CLAUDE_SEND_MESSAGE_TOOL,
  CLAUDE_SESSION_NAME_PATTERN,
  CLAUDE_SESSION_RECORDS_DIR,
} from './constants.js';

/** A session record's file: the process id of the CLI that wrote it. */
const RECORD_FILE = /^([1-9]\d*)\.json$/;

function sessionRecordsDir(): string {
  return path.join(os.homedir(), '.claude', CLAUDE_SESSION_RECORDS_DIR);
}

/** Whether process `pid` is running (one we may not signal still is). */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The name each running session is listed under for its peers, by session id.
 * Left out: a session no live CLI holds, one with no inbox (a version from
 * before session messaging writes no socket), and one whose name is not a
 * plain one (CLAUDE_SESSION_NAME_PATTERN: the name is handed to an agent as
 * an address, and a session can be renamed). Where several records name a
 * session (a resume in another terminal), the one updated last.
 */
export function sessionAddresses(dir: string = sessionRecordsDir()): Map<string, string> {
  const found = new Map<string, { name: string; updatedAt: number }>();
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return new Map(); // no record folder: no session messaging on this machine
  }
  for (const entry of entries) {
    // Regular files only: reading a pipe left under a record's name would never return.
    if (!entry.isFile()) continue;
    const pid = Number(RECORD_FILE.exec(entry.name)?.[1]);
    if (!Number.isInteger(pid)) continue;
    let record: unknown;
    try {
      record = JSON.parse(fs.readFileSync(path.join(dir, entry.name), 'utf8'));
    } catch {
      continue; // being written, or not a record
    }
    if (!isRecord(record)) continue;
    const { sessionId, name, messagingSocketPath, updatedAt } = record;
    if (typeof sessionId !== 'string' || sessionId === '') continue;
    if (typeof name !== 'string' || !CLAUDE_SESSION_NAME_PATTERN.test(name)) continue;
    if (typeof messagingSocketPath !== 'string' || messagingSocketPath === '') continue;
    if (!isRunning(pid)) continue;
    const at = typeof updatedAt === 'number' ? updatedAt : 0;
    const known = found.get(sessionId);
    if (!known || at > known.updatedAt) found.set(sessionId, { name, updatedAt: at });
  }
  return new Map([...found].map(([sessionId, { name }]) => [sessionId, name]));
}

export const claudeSessionMessaging: NonNullable<HookProvider['sessionMessaging']> = {
  toolName: CLAUDE_SEND_MESSAGE_TOOL,
  deliveryNote: CLAUDE_SEND_MESSAGE_NOTE,
  addresses: () => sessionAddresses(),
};
