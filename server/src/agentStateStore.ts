import { EventEmitter } from 'node:events';
import { appendFileSync } from 'node:fs';

import type { StateAdapter } from '../../core/src/adapter.js';
import type { AgentStatus } from '../../core/src/messages.js';
import type { PersistedAgent } from '../../core/src/schemas.js';
import { toPersistedAgent } from './agentPersistence.js';
import type { AgentState, AgentStatusReport, AgentTurnStatus } from './types.js';

/**
 * CI / e2e diagnostics: when PIXEL_AGENTS_DEBUG_LOG points to a writable
 * path, every broadcast is appended there with a timestamp. The test fixture
 * attaches the resulting file to Allure so failures can be analyzed without
 * local repro. Zero cost when the env var is unset.
 */
const DEBUG_LOG_PATH = process.env['PIXEL_AGENTS_DEBUG_LOG'];

function debugLogBroadcast(message: Record<string, unknown>): void {
  if (!DEBUG_LOG_PATH) return;
  try {
    const t = message.type as string;
    const id = message.id;
    const extras: string[] = [];
    if (id !== undefined) extras.push(`id=${id}`);
    if ('toolName' in message) extras.push(`toolName=${message.toolName}`);
    if ('status' in message) extras.push(`status=${message.status}`);
    if ('parentToolId' in message) extras.push(`parentToolId=${message.parentToolId}`);
    if ('toolId' in message) extras.push(`toolId=${message.toolId}`);
    appendFileSync(DEBUG_LOG_PATH, `${new Date().toISOString()} BCAST ${t} ${extras.join(' ')}\n`);
  } catch {
    /* never crash on diagnostic failure */
  }
}

/** Typed event map for AgentStateStore. */
export interface StoreEvents {
  agentAdded: (id: number, agent: AgentState) => void;
  agentRemoved: (id: number) => void;
  agentUpdated: (id: number, agent: AgentState, field: string) => void;
  broadcast: (message: Record<string, unknown>) => void;
  /** Every turn report (setAgentStatus), repeats included. */
  agentStatus: (id: number, status: AgentTurnStatus) => void;
}

/**
 * Centralized owner of the agents Map. Wraps a private Map<number, AgentState>
 * and exposes Map-compatible read/write methods. Emits typed events on
 * set()/delete() for reactive state changes.
 */
export class AgentStateStore {
  private readonly agents = new Map<number, AgentState>();
  private readonly emitter = new EventEmitter();
  readonly nextAgentId = { current: 1 };
  readonly nextTerminalIndex = { current: 1 };
  private adapter: StateAdapter | undefined;

  // ── Adapter ──────────────────────────────────────────────────

  setAdapter(adapter: StateAdapter): void {
    this.adapter = adapter;
  }

  getAdapter(): StateAdapter | undefined {
    return this.adapter;
  }

  // ── Map-compatible read ──────────────────────────────────────

  get(id: number): AgentState | undefined {
    return this.agents.get(id);
  }

  has(id: number): boolean {
    return this.agents.has(id);
  }

  get size(): number {
    return this.agents.size;
  }

  keys(): MapIterator<number> {
    return this.agents.keys();
  }

  values(): MapIterator<AgentState> {
    return this.agents.values();
  }

  entries(): MapIterator<[number, AgentState]> {
    return this.agents.entries();
  }

  forEach(
    cb: (agent: AgentState, id: number, map: Map<number, AgentState>) => void,
    thisArg?: unknown,
  ): void {
    this.agents.forEach(cb, thisArg);
  }

  [Symbol.iterator](): MapIterator<[number, AgentState]> {
    return this.agents[Symbol.iterator]();
  }

  // ── Event subscription ───────────────────────────────────────

  on<K extends keyof StoreEvents>(event: K, listener: StoreEvents[K]): this {
    this.emitter.on(event, listener as (...args: unknown[]) => void);
    return this;
  }

  off<K extends keyof StoreEvents>(event: K, listener: StoreEvents[K]): this {
    this.emitter.off(event, listener as (...args: unknown[]) => void);
    return this;
  }

  // ── Map-compatible write (emits events) ─────────────────────

  set(id: number, agent: AgentState): this {
    const isNew = !this.agents.has(id);
    this.agents.set(id, agent);
    if (isNew) {
      this.emitter.emit('agentAdded', id, agent);
    }
    return this;
  }

  delete(id: number): boolean {
    const existed = this.agents.delete(id);
    if (existed) {
      this.emitter.emit('agentRemoved', id);
    }
    return existed;
  }

  clear(): void {
    this.agents.clear();
  }

  // ── Broadcast (replaces direct webview.postMessage in server/) ─

  broadcast(message: Record<string, unknown>): void {
    debugLogBroadcast(message);
    this.emitter.emit('broadcast', message);
  }

  // ── Agent status ────────────────────────────────────────────

  /**
   * The ONE way an agent's turn status changes: recorded on the agent
   * (`turnStatus`, `isWaiting`, `turnActive`), told to every office (`agentStatus`), and announced to the
   * server's own followers (the `agentStatus` event: visits end on a turn).
   * Every signal — hooks, transcript heuristics, timers — reports through here.
   */
  setAgentStatus(id: number, report: AgentStatusReport): void {
    const status: AgentTurnStatus = report.active
      ? 'active'
      : report.awaitingInput
        ? 'waiting for input'
        : 'done';
    const agent = this.agents.get(id);
    if (agent) {
      agent.turnStatus = status;
      agent.awaitingAnswer = status === 'waiting for input';
      agent.isWaiting = !report.active;
      agent.turnActive = report.active;
    }
    const message: AgentStatus = report.active
      ? { type: 'agentStatus', id, status: 'active' }
      : { type: 'agentStatus', id, status: 'waiting', awaitingInput: report.awaitingInput };
    this.broadcast({ ...message });
    this.emitter.emit('agentStatus', id, status);
  }

  // ── Lifecycle ───────────────────────────────────────────────

  dispose(): void {
    this.emitter.removeAllListeners();
  }

  // ── Persistence ─────────────────────────────────────────────

  persist(): void {
    if (!this.adapter) {
      return;
    }
    const persisted: PersistedAgent[] = [];
    for (const agent of this.agents.values()) {
      const p = toPersistedAgent(agent);
      if (p) persisted.push(p);
    }
    this.adapter.saveAgents(persisted);
  }

  loadPersistedAgents(): PersistedAgent[] {
    return this.adapter?.loadAgents() ?? [];
  }
}
