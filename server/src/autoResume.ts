/**
 * Auto-resume: an agent whose response stream broke midway is told to go on.
 *
 * The CLI does not retry a response that breaks mid-stream (Claude: "API
 * Error: Connection lost mid-response"): it writes the error and the turn
 * just ends, and the agent sits idle until its user notices. These are short
 * upstream blips, so when an agent's transcript ends on one and stays quiet
 * for AUTO_RESUME_DELAY_MS, the office types `continue` into its terminal, as
 * its user would. At most AUTO_RESUME_MAX_IN_A_ROW times in a row per agent:
 * work done since (a tool that finished, or a turn that ended normally) starts
 * the count again, and past the cap the agent is left to its user. A long
 * autonomous run never ends its turn, so a cut an hour into it is a new blip,
 * not the same one again. Only that error (the provider's `isStreamCut`):
 * a refusal, a login or a usage limit is never answered with `continue`.
 *
 * Fed every transcript record (transcriptParser's record callback); types
 * through the surface's AgentTerminals, so only agents with a terminal of
 * this office are resumed (never adopted or headless ones).
 */

import { isRecord } from '../../core/src/isRecord.js';
import type { HookProvider } from '../../core/src/provider.js';
import type { AgentStateStore } from './agentStateStore.js';
import {
  AUTO_RESUME_DELAY_MS,
  AUTO_RESUME_MAX_IN_A_ROW,
  AUTO_RESUME_TEXT,
  MESSAGE_SUBMIT_DELAY_MS,
} from './constants.js';
import { pause } from './pause.js';
import type { AgentTerminals } from './terminal/agentTerminals.js';
import { PLAIN_INPUT_MODES, typeInto } from './terminal/agentTerminals.js';

interface AgentResumes {
  /** Resumes typed with no work done since (no tool finished, no turn ended). */
  inARow: number;
  /** The last conversation record (a user's or an assistant's) was a stream cut. */
  endsOnCut: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** A user record answering a tool call: the agent got work done. */
function carriesToolResult(record: Record<string, unknown>): boolean {
  if (record.type !== 'user' || !isRecord(record.message)) return false;
  const content = record.message.content;
  return Array.isArray(content) && content.some((b) => isRecord(b) && b.type === 'tool_result');
}

export interface AutoResumeOptions {
  store: Pick<AgentStateStore, 'get'>;
  provider: Pick<HookProvider, 'isStreamCut' | 'terminalInputModes'>;
  terminals: AgentTerminals;
  delayMs?: number;
  maxInARow?: number;
  submitDelayMs?: number;
}

export class AutoResume {
  private readonly agents = new Map<number, AgentResumes>();
  private readonly delayMs: number;
  private readonly maxInARow: number;
  private readonly submitDelayMs: number;

  constructor(private readonly opts: AutoResumeOptions) {
    this.delayMs = opts.delayMs ?? AUTO_RESUME_DELAY_MS;
    this.maxInARow = opts.maxInARow ?? AUTO_RESUME_MAX_IN_A_ROW;
    this.submitDelayMs = opts.submitDelayMs ?? MESSAGE_SUBMIT_DELAY_MS;
  }

  /** A record read off agent `agentId`'s transcript. */
  record(agentId: number, record: unknown): void {
    if (!this.opts.provider.isStreamCut || !isRecord(record)) return;
    // A sub-agent's turns in its lead's file are not the lead's.
    if (record.isSidechain === true) return;
    const state = this.stateOf(agentId);
    if (this.opts.provider.isStreamCut(record)) {
      state.endsOnCut = true;
      this.arm(agentId, state);
      return;
    }
    if (record.type === 'user' || record.type === 'assistant') {
      // The conversation went on (its user typed, or our `continue` landed).
      state.endsOnCut = false;
      this.disarm(state);
      if (carriesToolResult(record)) state.inARow = 0;
      return;
    }
    // A turn that ended normally starts the count again. (The CLI may close
    // the cut turn with its own turn_duration: that one counts for nothing.)
    if (record.type === 'system' && record.subtype === 'turn_duration' && !state.endsOnCut) {
      state.inARow = 0;
    }
  }

  /** The agent left the office. */
  forget(agentId: number): void {
    const state = this.agents.get(agentId);
    if (state) this.disarm(state);
    this.agents.delete(agentId);
  }

  dispose(): void {
    for (const id of [...this.agents.keys()]) this.forget(id);
  }

  private stateOf(agentId: number): AgentResumes {
    let state = this.agents.get(agentId);
    if (!state) {
      state = { inARow: 0, endsOnCut: false };
      this.agents.set(agentId, state);
    }
    return state;
  }

  private arm(agentId: number, state: AgentResumes): void {
    this.disarm(state);
    state.timer = setTimeout(() => {
      state.timer = undefined;
      void this.resume(agentId, state);
    }, this.delayMs);
  }

  private disarm(state: AgentResumes): void {
    if (state.timer) clearTimeout(state.timer);
    state.timer = undefined;
  }

  private async resume(agentId: number, state: AgentResumes): Promise<void> {
    const { store, terminals, provider } = this.opts;
    if (!state.endsOnCut || !store.get(agentId) || !terminals.has(agentId)) return;
    if (state.inARow >= this.maxInARow) {
      console.log(
        `[Pixel Agents] Auto-resume: agent ${agentId}'s response broke again; ${state.inARow} resumes in a row, left to its user`,
      );
      return;
    }
    state.inARow++;
    console.log(
      `[Pixel Agents] Auto-resume: agent ${agentId}'s response broke midway; typing "${AUTO_RESUME_TEXT}" (${state.inARow}/${this.maxInARow} in a row)`,
    );
    try {
      const screen = await terminals.screen(agentId);
      const modes = screen ?? provider.terminalInputModes ?? PLAIN_INPUT_MODES;
      const write = (bytes: string) => terminals.write(agentId, bytes);
      await typeInto(write, { text: AUTO_RESUME_TEXT }, modes);
      await pause(this.submitDelayMs);
      // Whatever came while the text landed, the conversation is the user's again.
      if (!state.endsOnCut || !terminals.has(agentId)) return;
      await typeInto(write, { keys: ['enter'] }, modes);
    } catch (err) {
      console.warn(`[Pixel Agents] Auto-resume: agent ${agentId}: ${String(err)}`);
    }
  }
}
