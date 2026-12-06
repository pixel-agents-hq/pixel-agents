import * as fs from 'fs';
import { StringDecoder } from 'string_decoder';

import { ClaudeLargeJsonLine } from './claudeLargeJsonLine.js';
import { ClaudeTeamDiagnostics } from './claudeTeamDiagnostics.js';
import {
  TEAM_EVIDENCE_ANCHOR_BYTES,
  TEAM_EVIDENCE_FILES,
  TEAM_EVIDENCE_LINE_BYTES,
  TEAM_EVIDENCE_LINE_PAGE_BYTES,
  TEAM_EVIDENCE_PARTIAL_BYTES,
  TEAM_EVIDENCE_READ_BYTES,
  TEAM_EVIDENCE_TAG_BYTES,
} from './constants.js';

export type SpawnExecution = 'background' | 'foreground' | 'unspecified' | 'invalid';
export function spawnExecution(input: Record<string, unknown>): SpawnExecution {
  const flag = input.run_in_background;
  if (flag === undefined) return 'unspecified';
  if (flag === true || flag === 'true') return 'background';
  if (flag === false || flag === 'false') return 'foreground';
  return 'invalid';
}
export interface TeamLaunch {
  toolUseId: string;
  taskId?: string;
  name: string;
  batch: number;
  callBatch: number;
}
interface Evidence {
  dev: number;
  ino: number;
  offset: number;
  size: number;
  mtime: number;
  ctime: number;
  tagsOnly: boolean;
  anchor: Buffer;
  needsContinuity: boolean;
  decoder: StringDecoder;
  partial: Buffer[];
  partialBytes: number;
  discarding: boolean;
  largeLine?: ClaudeLargeJsonLine;
  batch: number;
  barrier: number;
  invalid: boolean;
  tags?: { teamName: string; agentName?: string } | null;
  calls: Map<string, { name: string; execution: SpawnExecution; taskId?: string; batch: number }>;
  launches: Map<string, TeamLaunch>;
  legacyTeams: Map<string, { callBatch: number; batch: number }>;
}
export type TeamEvidenceRead =
  | { status: 'ready'; tags?: Evidence['tags']; launches: TeamLaunch[]; legacyTeams?: string[] }
  | { status: 'missing' | 'unavailable' | 'pending' | 'invalid' };
export interface TeamReadBudget {
  remaining: number;
}

/** Membership recovery only: independent mode cursors, bounded appends and line
 * storage. Skipped records establish a barrier; only complete call/result pairs
 * after that barrier can authorize membership. Existing characters are retained
 * by callers while recovery is pending or contradictory. */
export class ClaudeTeamEvidence {
  private files = new Map<string, Evidence>();
  constructor(private readonly diagnostics = new ClaudeTeamDiagnostics()) {}
  forget(file: string): void {
    this.files.delete(`full:${file}`);
    this.files.delete(`tags:${file}`);
  }
  clear(): void {
    this.files.clear();
    this.diagnostics.clear();
  }

  read(file: string, tagsOnly = false, budget?: TeamReadBudget): TeamEvidenceRead {
    const key = `${tagsOnly ? 'tags' : 'full'}:${file}`;
    let fd: number | undefined;
    try {
      // Negative/tag header cache: a single stat validates an unchanged header,
      // avoiding open/fstat/close for every historical session on every scan.
      const cached = this.files.get(key);
      if (!cached && budget && budget.remaining <= 0) return { status: 'pending' };
      if (tagsOnly && cached?.tags !== undefined && !cached.needsContinuity) {
        const current = fs.statSync(file);
        if (
          cached.dev === current.dev &&
          cached.ino === current.ino &&
          cached.size === current.size &&
          cached.mtime === current.mtimeMs &&
          cached.ctime === current.ctimeMs
        ) {
          this.files.delete(key);
          this.files.set(key, cached);
          return { status: 'ready', tags: cached.tags, launches: [] };
        }
      }
      fd = fs.openSync(file, 'r');
      const stat = fs.fstatSync(fd);
      let state = this.files.get(key);
      if (
        state &&
        (state.dev !== stat.dev ||
          state.ino !== stat.ino ||
          stat.size < state.size ||
          (!state.needsContinuity &&
            stat.size === state.size &&
            (state.mtime !== stat.mtimeMs || state.ctime !== stat.ctimeMs)))
      )
        state = undefined;
      if (state && (state.needsContinuity || stat.size > state.size)) {
        if (!state.anchor.length) state = undefined;
        else {
          const check = Buffer.alloc(state.anchor.length);
          const n = fs.readSync(fd, check, 0, check.length, state.offset - check.length);
          if (n !== check.length || !check.equals(state.anchor)) state = undefined;
          else state.needsContinuity = false;
        }
      }
      if (!state && cached) this.files.delete(key);
      // Do not populate/evict cache entries when this pass cannot advance.
      // Each incomplete line reserves its maximum allocation, including pages.
      const partialReservations = [...this.files.values()].filter((s) => s.partialBytes > 0).length;
      if (
        (!state || stat.size > state.offset) &&
        ((budget?.remaining ?? TEAM_EVIDENCE_READ_BYTES) <= 0 ||
          (!state?.partialBytes &&
            partialReservations * TEAM_EVIDENCE_LINE_BYTES >= TEAM_EVIDENCE_PARTIAL_BYTES))
      )
        return { status: 'pending' };
      if (!state && !tagsOnly) {
        const full = [...this.files].filter(([entry]) => entry.startsWith('full:'));
        if (full.length >= TEAM_EVIDENCE_FILES / 2) {
          // Never evict another director halfway through recovery. Wait for a
          // completed cursor to become replaceable, preserving bounded progress.
          const finished = full.find(
            ([, entry]) =>
              entry.offset === entry.size &&
              !entry.partialBytes &&
              !entry.discarding &&
              !entry.needsContinuity,
          );
          if (!finished) return { status: 'pending' };
          this.files.delete(finished[0]);
        }
      }
      if (!state) {
        state = {
          dev: stat.dev,
          ino: stat.ino,
          offset: 0,
          size: stat.size,
          mtime: stat.mtimeMs,
          ctime: stat.ctimeMs,
          tagsOnly,
          anchor: Buffer.alloc(0),
          needsContinuity: false,
          decoder: new StringDecoder('utf8'),
          partial: [],
          partialBytes: 0,
          discarding: false,
          batch: 0,
          barrier: 0,
          invalid: false,
          calls: new Map(),
          launches: new Map(),
          legacyTeams: new Map(),
        };
      }
      this.files.delete(key);
      this.files.set(key, state);
      // Independent LRUs: historical header traffic cannot expel active full
      // recovery cursors. Both modes remain bounded, even with many directors.
      const modePrefix = tagsOnly ? 'tags:' : 'full:';
      const modeKeys = [...this.files.keys()].filter((entry) => entry.startsWith(modePrefix));
      if (modeKeys.length > TEAM_EVIDENCE_FILES / 2) this.files.delete(modeKeys[0]);
      if (tagsOnly && state.tags !== undefined) {
        state.size = stat.size;
        state.mtime = stat.mtimeMs;
        state.ctime = stat.ctimeMs;
        return { status: 'ready', tags: state.tags, launches: [] };
      }
      if (stat.size > state.offset) {
        const allowance = Math.min(
          tagsOnly ? TEAM_EVIDENCE_TAG_BYTES : TEAM_EVIDENCE_READ_BYTES,
          budget?.remaining ?? TEAM_EVIDENCE_READ_BYTES,
        );
        if (allowance <= 0) return { status: 'pending' };
        const buffer = Buffer.alloc(Math.min(stat.size - state.offset, allowance));
        const n = fs.readSync(fd, buffer, 0, buffer.length, state.offset);
        if (n !== buffer.length) {
          this.files.delete(key);
          return { status: 'unavailable' };
        }
        if (budget) budget.remaining -= n;
        state.offset += n;
        state.anchor = Buffer.from(buffer.subarray(Math.max(0, n - TEAM_EVIDENCE_ANCHOR_BYTES)));
        this.consume(state, state.decoder.write(buffer));
      }
      state.size = stat.size;
      state.mtime = stat.mtimeMs;
      state.ctime = stat.ctimeMs;
      const after = fs.fstatSync(fd);
      const currentPath = fs.statSync(file);
      if (
        currentPath.dev !== stat.dev ||
        currentPath.ino !== stat.ino ||
        after.size < stat.size ||
        (after.size === stat.size &&
          (after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs))
      ) {
        this.files.delete(key);
        return { status: 'pending' };
      }
      if (after.size > stat.size) {
        // Keep progress only provisionally. The next query must verify the
        // previous read boundary before any new evidence can be returned.
        if (state.anchor.length) {
          state.needsContinuity = true;
          // Remember the observed tail too: shrinking back to the original
          // size is still a truncation on the next query, even if unread.
          state.size = after.size;
          state.mtime = after.mtimeMs;
          state.ctime = after.ctimeMs;
        } else this.files.delete(key);
        return { status: 'pending' };
      }
      if (state.invalid) return { status: 'invalid' };
      if (tagsOnly && state.tags !== undefined)
        return { status: 'ready', tags: state.tags, launches: [] };
      if (
        state.offset !== stat.size ||
        state.partialBytes ||
        state.discarding ||
        (state.anchor.length > 0 && state.anchor.at(-1) !== '\n'.charCodeAt(0))
      )
        return { status: 'pending' };
      return {
        status: 'ready',
        tags: state.tags,
        launches: [...state.launches.values()].filter((l) => l.callBatch > state.barrier),
        legacyTeams: [...state.legacyTeams]
          .filter(([, proof]) => proof.callBatch > state.barrier)
          .map(([team]) => team),
      };
    } catch (error) {
      this.files.delete(key);
      return {
        status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unavailable',
      };
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }

  private gap(state: Evidence, oversized: boolean): void {
    state.barrier = ++state.batch;
    this.diagnostics.warn(oversized ? 'oversized-line-skipped' : 'corrupt-line-skipped');
  }
  private appendPartial(state: Evidence, fragment: string): void {
    const bytes = Buffer.from(fragment, 'utf8');
    let source = 0;
    while (source < bytes.length) {
      const pageOffset = state.partialBytes % TEAM_EVIDENCE_LINE_PAGE_BYTES;
      if (pageOffset === 0) state.partial.push(Buffer.allocUnsafe(TEAM_EVIDENCE_LINE_PAGE_BYTES));
      const count = Math.min(bytes.length - source, TEAM_EVIDENCE_LINE_PAGE_BYTES - pageOffset);
      bytes.copy(state.partial[state.partial.length - 1], pageOffset, source, source + count);
      source += count;
      state.partialBytes += count;
    }
  }
  private consume(state: Evidence, text: string): void {
    let start = 0;
    while (start < text.length) {
      if (state.tagsOnly && state.tags !== undefined) {
        state.partial = [];
        state.partialBytes = 0;
        return;
      }
      const end = text.indexOf('\n', start);
      const fragment = text.slice(start, end < 0 ? text.length : end);
      let completeLine: string | undefined;
      if (!state.discarding) {
        const bytes = Buffer.byteLength(fragment, 'utf8');
        if (state.partialBytes + bytes > TEAM_EVIDENCE_LINE_BYTES) {
          state.largeLine = new ClaudeLargeJsonLine();
          state.largeLine.write(Buffer.concat(state.partial, state.partialBytes).toString('utf8'));
          state.largeLine.write(fragment);
          state.partial = [];
          state.partialBytes = 0;
          state.discarding = true;
          this.diagnostics.warn('oversized-line-skipped');
        } else if (end >= 0 && state.partialBytes === 0) completeLine = fragment;
        else this.appendPartial(state, fragment);
      } else state.largeLine?.write(fragment);
      if (end < 0) return;
      if (state.discarding) {
        if (!state.largeLine?.harmless()) this.gap(state, true);
        else if (state.tags === undefined && state.largeLine.conversational) state.tags = null;
      }
      if (!state.discarding) {
        const line =
          completeLine ?? Buffer.concat(state.partial, state.partialBytes).toString('utf8');
        if (line.trim()) {
          try {
            this.ingest(state, JSON.parse(line) as Record<string, unknown>);
          } catch {
            this.gap(state, false);
          }
        }
      }
      if (state.partial.length) state.partial = [];
      state.partialBytes = 0;
      state.discarding = false;
      state.largeLine = undefined;
      start = end + 1;
    }
  }
  private ingest(state: Evidence, record: Record<string, unknown>): void {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      this.gap(state, false);
      return;
    }
    state.batch++;
    if (state.tags === undefined) {
      if (typeof record.teamName === 'string')
        state.tags = {
          teamName: record.teamName,
          agentName: typeof record.agentName === 'string' ? record.agentName : undefined,
        };
      else if (record.type === 'user' || record.type === 'assistant') state.tags = null;
    }
    if (state.tagsOnly) return;
    const message = record.message as { content?: unknown } | undefined;
    const content = message?.content ?? record.content;
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      if (
        record.type === 'assistant' &&
        block.type === 'tool_use' &&
        block.name === 'Agent' &&
        typeof block.id === 'string'
      ) {
        const input = block.input;
        if (!input || typeof input.name !== 'string' || !input.name) continue;
        const call = { name: input.name, execution: spawnExecution(input), batch: state.batch };
        const previous = state.calls.get(block.id);
        if (previous && (previous.name !== call.name || previous.execution !== call.execution))
          this.conflict(state);
        state.calls.set(block.id, previous ?? call);
      }
      if (
        record.type !== 'user' ||
        block.type !== 'tool_result' ||
        typeof block.tool_use_id !== 'string' ||
        (block.is_error !== undefined && block.is_error !== false)
      )
        continue;
      const call = state.calls.get(block.tool_use_id);
      if (!call || call.execution === 'foreground' || call.execution === 'invalid') continue;
      const text =
        typeof block.content === 'string'
          ? block.content
          : Array.isArray(block.content)
            ? block.content
                .map((b: { text?: unknown } | null) => (typeof b?.text === 'string' ? b.text : ''))
                .join('\n')
            : '';
      // Do not widen this historical grammar based on the observed id suffix.
      const ids = [...text.matchAll(/\bagent_id:\s*([A-Za-z0-9_-]+)(?=\s|$)/g)];
      const legacyMatches = [
        ...text.matchAll(/^agent_id: ([A-Za-z0-9_-]+)@([A-Za-z0-9_-]+)\r?$/gm),
      ];
      const legacy = legacyMatches.length === 1 ? legacyMatches[0] : undefined;
      if (!ids.length && legacy) {
        if (legacy[1] === call.name)
          state.legacyTeams.set(legacy[2], { callBatch: call.batch, batch: state.batch });
        continue;
      }
      const asyncLaunch = Array.isArray(block.content)
        ? block.content.some(
            (part: { text?: unknown } | null) =>
              typeof part?.text === 'string' &&
              part.text.startsWith('Async agent launched successfully.'),
          )
        : text.startsWith('Async agent launched successfully.');
      if (!ids.length && asyncLaunch) continue;
      if (ids.length > 1) {
        this.diagnostics.warn('agent-result-multiple-ids');
        this.conflict(state);
        continue;
      }
      const launch: TeamLaunch = {
        toolUseId: block.tool_use_id,
        taskId: ids[0]?.[1],
        name: call.name,
        batch: state.batch,
        callBatch: call.batch,
      };
      if (!launch.taskId) {
        this.diagnostics.warn('agent-result-missing-id');
        state.launches.set(`pending:${launch.toolUseId}`, launch);
        continue;
      }
      if (call.taskId !== undefined && call.taskId !== launch.taskId) {
        this.conflict(state);
        continue;
      }
      call.taskId = launch.taskId;
      const previous = state.launches.get(launch.taskId);
      if (previous && previous.toolUseId !== launch.toolUseId) {
        this.conflict(state);
        continue;
      }
      state.launches.delete(`pending:${launch.toolUseId}`);
      if (!previous) state.launches.set(launch.taskId, launch);
    }
  }
  private conflict(state: Evidence): void {
    state.invalid = true;
    this.diagnostics.warn('identity-conflict');
  }
}
