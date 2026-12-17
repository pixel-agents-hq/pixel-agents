import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import { isRecord } from '../../../../core/src/isRecord.js';
import { createAgentState } from '../../agentState.js';
import type { AgentStateStore } from '../../agentStateStore.js';
import { assignPaletteIfNeeded } from '../../paletteAssigner.js';
import type { AgentState } from '../../types.js';
import { applyCodexRecord } from './activity.js';
import { codexSessions, originator } from './launch.js';

const chunkSize = 256 * 1024;
const maxLine = 2 * 1024 * 1024;
const recentMs = 5 * 60_000;

function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
}

// Byte cursors, not string lengths. A write may split a multibyte character.
// Skip oversized records (e.g. screenshots) through their terminating newline.
export class RolloutReader {
  private pending = Buffer.alloc(0);
  private skipping = false;

  async read(
    file: string,
    offset: number,
    receive: (record: unknown) => void,
    headerOnly = false,
  ): Promise<number> {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size === offset) return offset;
    if (stat.size < offset) {
      this.pending = Buffer.alloc(0);
      this.skipping = false;
      offset = 0;
    }
    const handle = await fs.open(file, 'r');
    try {
      const buf = Buffer.alloc(Math.min(headerOnly ? 32768 : chunkSize, stat.size - offset));
      const { bytesRead } = await handle.read(buf, 0, buf.length, offset);
      let start = 0;
      while (start < bytesRead) {
        const end = buf.indexOf(10, start);
        const part = buf.subarray(start, end < 0 ? bytesRead : end);
        if (this.pending.length + part.length > maxLine) this.skipping = true;
        if (!this.skipping) this.pending = Buffer.concat([this.pending, part]);
        if (end < 0) break;
        if (!this.skipping) receive(parse(this.pending));
        if (headerOnly) return offset + end + 1;
        this.pending = Buffer.alloc(0);
        this.skipping = false;
        start = end + 1;
      }
      return offset + bytesRead;
    } finally {
      await handle.close();
    }
  }
}

function dayDir(root: string, day: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return path.join(root, String(day.getFullYear()), two(day.getMonth() + 1), two(day.getDate()));
}

interface Meta {
  origin: string;
  id: string;
  cwd: string;
}

async function metadata(file: string): Promise<Meta | null | undefined> {
  let meta: Meta | null | undefined;
  const reader = new RolloutReader();
  let offset = 0;
  while (meta === undefined && offset < maxLine) {
    const next = await reader.read(
      file,
      offset,
      (record) => {
        if (meta !== undefined) return;
        meta = null;
        if (!isRecord(record) || record.type !== 'session_meta' || !isRecord(record.payload))
          return;
        const { originator, id, cwd, source } = record.payload;
        if (isRecord(source) && source.subagent) return;
        if (typeof originator === 'string' && typeof id === 'string' && typeof cwd === 'string') {
          meta = { origin: originator, id, cwd };
        }
      },
      true,
    );
    if (next === offset) break;
    offset = next;
  }
  return offset >= maxLine && !meta ? null : meta;
}

// One scanner per office. Only launched agents are followed unless the
// standalone operator explicitly opts into watching a particular folder.
export class CodexRollouts {
  private readonly readers = new Map<number, RolloutReader>();
  private readonly known = new Map<string, Meta | null>();
  private readonly adopted = new Set<string>();
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  private disposed = false;
  private lastScan = 0;

  constructor(
    private readonly store: AgentStateStore,
    private readonly root = codexSessions(),
    private readonly watchFolder?: string,
  ) {}

  private added = (_id: number, agent: AgentState) => {
    if (agent.providerId === 'codex') this.start();
  };

  private removed = (id: number) => {
    this.readers.delete(id);
  };

  listen(): void {
    this.store.on('agentAdded', this.added).on('agentRemoved', this.removed);
    if (this.watchFolder) this.start();
  }

  private start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), 500);
    this.timer.unref();
  }

  dispose(): void {
    this.disposed = true;
    clearInterval(this.timer);
    this.store.off('agentAdded', this.added).off('agentRemoved', this.removed);
    this.readers.clear();
    this.known.clear();
  }

  async poll(now = Date.now()): Promise<void> {
    if (this.busy || this.disposed) return;
    this.busy = true;
    try {
      const agents = [...this.store.values()].filter((a) => a.providerId === 'codex');
      if (!agents.length && !this.watchFolder) {
        clearInterval(this.timer);
        this.timer = undefined;
        this.known.clear();
        return;
      }
      if (now - this.lastScan >= 1500) {
        this.lastScan = now;
        await this.discover(agents, now);
      }
      for (const agent of agents) {
        if (this.disposed || this.store.get(agent.id) !== agent) continue;
        if (!path.basename(agent.jsonlFile).startsWith('rollout-')) continue;
        const reader = this.readers.get(agent.id) ?? new RolloutReader();
        this.readers.set(agent.id, reader);
        try {
          agent.fileOffset = await reader.read(agent.jsonlFile, agent.fileOffset, (record) => {
            if (!this.disposed && this.store.get(agent.id) === agent) {
              applyCodexRecord(this.store, agent, record);
            }
          });
        } catch {
          // A rollout can disappear on archive or while the CLI rotates files.
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async discover(agents: AgentState[], now: number): Promise<void> {
    const launches = new Map(
      agents.filter((a) => !a.isExternal).map((a) => [originator(a.sessionId), a]),
    );
    const seen = new Set<string>();
    for (const date of [new Date(now), new Date(now - 86400000)]) {
      const dir = dayDir(this.root, date);
      const files = await fs.readdir(dir).catch(() => []);
      for (const name of files.sort().reverse()) {
        if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) continue;
        if (this.disposed) return;
        const file = path.join(dir, name);
        seen.add(file);
        try {
          let meta = this.known.get(file);
          if (meta === undefined) {
            // Stop after the session header even when many turns fit in one read.
            meta = await metadata(file);
            if (meta === undefined) continue;
            this.known.set(file, meta);
          }
          if (!meta || this.disposed) continue;
          const agent = launches.get(meta.origin);
          if (agent && this.store.get(agent.id) === agent) {
            launches.delete(meta.origin);
            if (agent.jsonlFile === file) continue;
            agent.jsonlFile = file;
            agent.fileOffset = 0;
            this.readers.delete(agent.id);
            this.store.persist();
          } else if (
            this.watchFolder &&
            meta.cwd === this.watchFolder &&
            !meta.origin.startsWith('pixel-agents-') &&
            !this.adopted.has(file)
          ) {
            const stat = await fs.lstat(file);
            if (!stat.isFile() || now - stat.mtimeMs > recentMs || this.disposed) continue;
            this.adopted.add(file);
            const external = createAgentState({
              id: this.store.nextAgentId.current++,
              sessionId: meta.id,
              providerId: 'codex',
              isExternal: true,
              nickname: 'Codex',
              cwd: meta.cwd,
              directoryName: path.basename(meta.cwd),
              projectDir: dir,
              jsonlFile: file,
              lastDataAt: stat.mtimeMs,
              fileOffset: Math.max(0, stat.size - chunkSize),
            });
            assignPaletteIfNeeded(external, this.store);
            this.store.set(external.id, external);
            agents.push(external);
          }
        } catch {
          // Concurrent creation, deletion or a partially written header. Retry next scan.
        }
      }
    }
    for (const file of this.known.keys()) {
      if (!seen.has(file)) {
        this.known.delete(file);
        this.adopted.delete(file);
      }
    }
  }
}
