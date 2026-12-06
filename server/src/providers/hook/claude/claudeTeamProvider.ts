import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isRecord } from '../../../../../core/src/isRecord.js';
import type { SpawnNotice, TeamProvider } from '../../../../../core/src/teamProvider.js';
import { ClaudeTeamDiagnostics } from './claudeTeamDiagnostics.js';
import { ClaudeTeamEvidence, spawnExecution } from './claudeTeamEvidence.js';
import {
  CLAUDE_SUBAGENT_TOOLS,
  TEAM_EVIDENCE_FILES,
  TEAM_EVIDENCE_SCAN_BYTES,
} from './constants.js';

/**
 * Claude Code implementation of the TeamProvider interface.
 *
 * Encapsulates every Claude-specific path, field name, and tool identifier
 * for the Agent Teams feature. Adding support for a new CLI means creating a
 * sibling file; no changes to hookEventHandler.ts or fileWatcher.ts.
 */

// ── Internal helpers (not exposed on the public TeamProvider interface) ──

/** Claude stores teammate metadata in a sidecar `<file>.meta.json`. */
function sidecarPath(jsonlPath: string): string {
  return jsonlPath.replace(/\.jsonl$/, '.meta.json');
}

interface SidecarMeta {
  identityMalformed: boolean;
  agentType?: string;
  toolUseId?: string;
  description?: string;
  name?: string;
  teamName?: string;
  spawnedAgentType?: unknown;
  taskKind?: unknown;
  spawnDepth?: unknown;
}
type SidecarRead =
  { status: 'ready'; meta: SidecarMeta } | { status: 'missing' | 'unavailable' | 'invalid' };
function parseSidecarMeta(jsonlPath: string): SidecarRead {
  try {
    const data: unknown = JSON.parse(fs.readFileSync(sidecarPath(jsonlPath), 'utf-8'));
    if (
      !isRecord(data) ||
      (data.teamName === undefined && (typeof data.agentType !== 'string' || !data.agentType)) ||
      (data.teamName !== undefined && (typeof data.teamName !== 'string' || !data.teamName))
    )
      return { status: 'invalid' };
    return {
      status: 'ready',
      meta: {
        identityMalformed:
          (data.toolUseId !== undefined && typeof data.toolUseId !== 'string') ||
          (data.name !== undefined && typeof data.name !== 'string'),
        agentType: typeof data.agentType === 'string' ? data.agentType : undefined,
        toolUseId: typeof data.toolUseId === 'string' ? data.toolUseId : undefined,
        description: typeof data.description === 'string' ? data.description : undefined,
        name: typeof data.name === 'string' ? data.name : undefined,
        teamName: typeof data.teamName === 'string' ? data.teamName : undefined,
        spawnedAgentType: data.spawnedAgentType,
        taskKind: data.taskKind,
        spawnDepth: data.spawnDepth,
      },
    };
  } catch (error) {
    return {
      status:
        error instanceof SyntaxError
          ? 'invalid'
          : (error as NodeJS.ErrnoException).code === 'ENOENT'
            ? 'missing'
            : 'unavailable',
    };
  }
}

/** Claude stores teammate JSONL files at `<projectDir>/<leadSessionId>/subagents/`. */
function teammateDir(projectDir: string, leadSessionId: string): string {
  return path.join(projectDir, leadSessionId, 'subagents');
}

/** Spawn tool_result line identifying the spawned agent: `agent_id: <name>@<team>`.
 *  Historical harnesses expose the team directly here. The 2.1.33x individual
 *  agent_id format instead needs call/result/sidecar/registry correlation. */
const AGENT_ID_RESULT_PATTERN = /^agent_id: ([A-Za-z0-9_-]+)@([A-Za-z0-9_-]+)\r?$/gm;

/** The text parts of a tool_result content value (string or content-block array). */
function toolResultTexts(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((item) =>
    typeof item === 'object' &&
    item !== null &&
    typeof (item as { text?: unknown }).text === 'string'
      ? [(item as { text: string }).text]
      : [],
  );
}

/** Flatten a tool_result content value to one text. */
function toolResultText(content: unknown): string {
  return toolResultTexts(content).join('\n');
}

/** The first capture of `pattern` in any of the texts. */
function firstMatch(texts: string[], pattern: RegExp): string | undefined {
  for (const text of texts) {
    const match = pattern.exec(text);
    if (match) return match[1];
  }
  return undefined;
}

/** How an async (background) spawn's tool_result begins; it then names the
 *  agent: "agentId: <id>". */
const ASYNC_LAUNCH_PREFIX = 'Async agent launched successfully.';
const ASYNC_LAUNCH_AGENT_ID = /\bagentId: ([A-Za-z0-9_-]+)/;
/** SendMessage to a STOPPED agent revives it, and its result says which:
 *  `{"success":true,"message":"Resuming agent impl-07","resumedAgentId":"ad19…"}`.
 *  Messages to running agents carry no resumedAgentId. */
const REVIVE_TOOL = 'SendMessage';
const RESUMED_AGENT_ID = /"resumedAgentId"\s*:\s*"([A-Za-z0-9_-]+)"/;

/** A background agent that stops with background work of its own still
 *  running (a background Bash, a Monitor) gets a completion-shaped notice
 *  while it lives (Claude Code 2.1.309), with the same <status> as its final
 *  one: `<summary>Agent "…" is waiting on its own background work</summary>`
 *  and a note that "the result below may be interim". Only these tell the
 *  two apart. */
const INTERIM_NOTICE_SUMMARY = /<summary>[^<]*is waiting on its own background work\s*<\/summary>/;
const INTERIM_NOTICE_NOTE = /<note>[^<]*\bmay be interim\b[^<]*<\/note>/;

/** Background agents' completion notices arrive as an `enqueue`
 *  queue-operation on the lead's transcript, its string content one or more
 *  `<task-notification>`s naming the agent by `<tool-use-id>` (the spawn's),
 *  `<task-id>` (the agent's) or both. A crash notice lists several task ids. */
function readSpawnNotices(
  record: Record<string, unknown>,
): { notices: SpawnNotice[]; at?: number } | null {
  if (record.type !== 'queue-operation' || record.operation !== 'enqueue') return null;
  if (typeof record.content !== 'string') return null;
  const notices = record.content
    .split('<task-notification>')
    .map((notice) => ({
      toolIds: [...notice.matchAll(/<tool-use-id>(.*?)<\/tool-use-id>/g)].map((m) => m[1]),
      taskIds: [...notice.matchAll(/<task-id>(.*?)<\/task-id>/g)].map((m) => m[1]),
      interim: INTERIM_NOTICE_SUMMARY.test(notice) || INTERIM_NOTICE_NOTE.test(notice),
    }))
    .filter((notice) => notice.toolIds.length > 0 || notice.taskIds.length > 0);
  const at = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN;
  return Number.isNaN(at) ? { notices } : { notices, at };
}

/** The tool_use ids a record's tool_result blocks answer. */
function toolResultIds(record: Record<string, unknown>): string[] {
  const message = record.message as { content?: unknown } | undefined;
  if (!Array.isArray(message?.content)) return [];
  return message.content.flatMap((block: unknown) => {
    const b = block as { type?: unknown; tool_use_id?: unknown } | null;
    return b?.type === 'tool_result' && typeof b.tool_use_id === 'string' ? [b.tool_use_id] : [];
  });
}

/** Claude names a sidecar-backed spawn's transcript after its agent id. */
const AGENT_TRANSCRIPT_NAME = /^agent-([A-Za-z0-9_-]+)\.jsonl$/;

/** Session-transcript filename: `<uuid>.jsonl`. Anything else in the project dir
 *  (sidecars, editor droppings) is not a candidate teammate transcript. */
const SESSION_FILE_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;

// ── Public TeamProvider implementation ──

const TEAMMATE_SPAWN_TOOLS: ReadonlySet<string> = new Set(['Agent']);

type ConfigRead =
  | { status: 'ready'; data: Record<string, unknown> }
  | { status: 'missing' | 'unavailable' | 'invalid' };
type Entry = ReturnType<TeamProvider['discoverTeammates']>[number];

/** Each runtime/recovery test can own a fresh index. No registry identity is
 * persisted in module globals: the transcript is the recoverable evidence. */
export function createClaudeTeamProvider(): TeamProvider {
  const diagnostics = new ClaudeTeamDiagnostics();
  const evidence = new ClaudeTeamEvidence(diagnostics);
  const missingRegistries = new Set<string>();
  const legacyOwners = new Map<string, Set<string>>();
  let scope:
    | {
        configs: Map<string, ConfigRead>;
        transcripts: Map<string, ReturnType<ClaudeTeamEvidence['read']>>;
        sidecars: Map<string, SidecarRead>;
        budget: { remaining: number };
        absence: Map<string, 'pending' | 'missing'>;
        classified: Map<string, 'confirmed-team' | 'confirmed-non-team' | 'pending' | 'invalid'>;
      }
    | undefined;
  function beginScan() {
    scope ??= {
      configs: new Map(),
      transcripts: new Map(),
      sidecars: new Map(),
      budget: { remaining: TEAM_EVIDENCE_SCAN_BYTES },
      absence: new Map(),
      classified: new Map(),
    };
  }
  function endScan() {
    scope = undefined;
  }
  function scoped<T>(fn: () => T): T {
    const own = !scope;
    if (own) beginScan();
    try {
      return fn();
    } finally {
      if (own) endScan();
    }
  }
  function transcript(file: string, tagsOnly = false) {
    const key = tagsOnly ? `tags:${file}` : file;
    const cached = scope!.transcripts.get(key);
    if (cached) return cached;
    const result = evidence.read(file, tagsOnly, scope!.budget);
    const session = path.basename(file, '.jsonl');
    if (result.status === 'ready') {
      if (result.tags && !result.tags.agentName)
        legacyOwners.set(session, new Set([result.tags.teamName]));
      else if (!tagsOnly) legacyOwners.set(session, new Set(result.legacyTeams ?? []));
      while (legacyOwners.size > TEAM_EVIDENCE_FILES)
        legacyOwners.delete(legacyOwners.keys().next().value!);
    }
    scope!.transcripts.set(key, result);
    return result;
  }
  function sidecar(file: string) {
    if (!scope!.sidecars.has(file)) scope!.sidecars.set(file, parseSidecarMeta(file));
    return scope!.sidecars.get(file)!;
  }
  function config(team: string): ConfigRead {
    const cached = scope!.configs.get(team);
    if (cached) return cached;
    let result: ConfigRead;
    if (!/^[A-Za-z0-9_-]+$/.test(team)) result = { status: 'invalid' };
    else {
      try {
        const data: unknown = JSON.parse(
          fs.readFileSync(
            path.join(os.homedir(), '.claude', 'teams', team, 'config.json'),
            'utf-8',
          ),
        );
        result =
          isRecord(data) && Array.isArray(data.members)
            ? { status: 'ready', data }
            : { status: 'invalid' };
      } catch (error) {
        result = {
          status:
            error instanceof SyntaxError
              ? 'invalid'
              : (error as NodeJS.ErrnoException).code === 'ENOENT'
                ? 'missing'
                : 'unavailable',
        };
      }
    }
    scope!.configs.set(team, result);
    return result;
  }
  function registry(team: string, session: string): Map<string, Record<string, unknown>> | null {
    const read = config(team);
    if (read.status !== 'ready') return null;
    const data = read.data;
    if (
      data.name !== team ||
      data.leadSessionId !== session ||
      data.leadAgentId !== `team-lead@${team}`
    )
      return null;
    const members = new Map<string, Record<string, unknown>>();
    for (const member of data.members as unknown[]) {
      if (
        !isRecord(member) ||
        typeof member.name !== 'string' ||
        !member.name ||
        members.has(member.name) ||
        member.agentId !== `${member.name}@${team}` ||
        member.backendType !== 'in-process' ||
        typeof member.agentType !== 'string' ||
        !member.agentType ||
        (member.isActive !== undefined && typeof member.isActive !== 'boolean')
      )
        return null;
      members.set(member.name, member);
    }
    return members.has('team-lead') ? members : null;
  }
  type Candidate = {
    status: 'confirmed-team' | 'confirmed-non-team' | 'pending' | 'invalid';
    launch: import('./claudeTeamEvidence.js').TeamLaunch;
    teamName?: string;
    entry?: Entry;
    departed?: boolean;
  };
  function classify(project: string, session: string, launch: Candidate['launch']): Candidate {
    const file = launch.taskId
      ? path.join(teammateDir(project, session), `agent-${launch.taskId}.jsonl`)
      : undefined;
    const result = (status: Candidate['status'], rest: Partial<Candidate> = {}): Candidate => {
      if (file) scope!.classified.set(file, status);
      return { status, launch, ...rest };
    };
    if (!file) return result('pending');
    const read = sidecar(file);
    if (read.status !== 'ready') {
      if (read.status === 'invalid') diagnostics.warn('sidecar-rejected');
      return result(read.status === 'invalid' ? 'invalid' : 'pending');
    }
    const meta = read.meta;
    if (
      meta.identityMalformed ||
      (meta.name !== undefined && meta.name !== launch.name) ||
      (meta.toolUseId !== undefined && meta.toolUseId !== launch.toolUseId)
    ) {
      diagnostics.warn('sidecar-rejected', meta.teamName);
      return result('invalid');
    }
    // Positive ordinary evidence is not interchangeable with a contradiction.
    if (!meta.teamName) {
      if (meta.taskKind === 'in_process_teammate') {
        diagnostics.warn('sidecar-rejected');
        return result('invalid');
      }
      return result('confirmed-non-team');
    }
    if (
      meta.name !== launch.name ||
      typeof meta.spawnedAgentType !== 'string' ||
      (meta.taskKind !== undefined && meta.taskKind !== 'in_process_teammate') ||
      (meta.spawnDepth !== undefined && meta.spawnDepth !== 0)
    ) {
      diagnostics.warn('sidecar-rejected', meta.teamName);
      return result('invalid', { teamName: meta.teamName });
    }
    const members = registry(meta.teamName, session);
    if (!members) {
      diagnostics.warn('registry-rejected', meta.teamName);
      return result(config(meta.teamName).status === 'ready' ? 'invalid' : 'pending', {
        teamName: meta.teamName,
      });
    }
    const member = members.get(launch.name);
    if (!member) {
      // A verified registry departure rejects this role, not the independently
      // proven peers of that same generation. It never authorizes admission.
      diagnostics.warn('sidecar-rejected', meta.teamName);
      return result('invalid', { teamName: meta.teamName, departed: true });
    }
    if (launch.name === 'team-lead' || member.agentType !== meta.spawnedAgentType) {
      diagnostics.warn('sidecar-rejected', meta.teamName);
      return result('invalid', { teamName: meta.teamName });
    }
    if (meta.agentType !== launch.name && meta.agentType !== member.agentType)
      diagnostics.warn('unexpected-agent-type', meta.teamName);
    try {
      const fd = fs.openSync(file, 'r');
      fs.closeSync(fd);
    } catch {
      return result('pending', { teamName: meta.teamName });
    }
    return result('confirmed-team', {
      teamName: meta.teamName,
      entry:
        member.isActive === false
          ? undefined
          : {
              jsonlPath: file,
              teammateName: launch.name,
              teamName: meta.teamName,
              toolUseId: launch.toolUseId,
              taskId: launch.taskId,
              name: launch.name,
              description: meta.description,
            },
    });
  }
  function implicit(
    project: string,
    session: string,
  ): { teamName: string; entries: Entry[] } | null {
    const read = transcript(path.join(project, `${session}.jsonl`));
    if (read.status !== 'ready' || !read.launches.length) return null;
    const candidates = read.launches.map((launch) => classify(project, session, launch));
    const valid = candidates.filter((c) => c.status === 'confirmed-team');
    if (!valid.length) return null;
    const latestBatch = valid.reduce((batch, c) => Math.max(batch, c.launch.batch), 0);
    const teams = new Set(
      valid.filter((c) => c.launch.batch === latestBatch).map((c) => c.teamName!),
    );
    if (teams.size !== 1) return null;
    const teamName = [...teams][0];
    if (
      candidates.some(
        (c) =>
          (c.status === 'pending' || c.status === 'invalid') &&
          c.launch.batch >= latestBatch &&
          !(c.departed && c.teamName === teamName),
      )
    )
      return null;
    const byName = new Map<string, Candidate[]>();
    for (const c of valid) {
      if (c.teamName !== teamName) continue;
      const group = byName.get(c.launch.name) ?? [];
      if (!group.length || group[0].launch.batch < c.launch.batch) byName.set(c.launch.name, [c]);
      else if (group[0].launch.batch === c.launch.batch) group.push(c);
    }
    const entries: Entry[] = [];
    for (const group of byName.values()) {
      if (group.length !== 1) return null;
      const candidate = group[0];
      if (
        candidates.some(
          (c) =>
            c.launch.name === candidate.launch.name &&
            c.launch.batch > candidate.launch.batch &&
            (c.status === 'pending' || c.status === 'invalid'),
        )
      )
        continue;
      if (candidate.entry) entries.push(candidate.entry);
    }
    return { teamName, entries };
  }
  return {
    beginScan,
    endScan,
    forgetSession(file) {
      evidence.forget(file);
      legacyOwners.delete(path.basename(file, '.jsonl'));
    },
    reset() {
      evidence.clear();
      missingRegistries.clear();
      legacyOwners.clear();
      endScan();
    },

    providerId: 'claude',

    teammateSpawnTools: TEAMMATE_SPAWN_TOOLS,
    withinTurnSubagentTools: new Set(['Task']),

    isTeammateSpawnCall(toolName, toolInput) {
      // Preserve the historical boolean-only spawn/tmux hint. It is not
      // membership proof for 2.1.33x; correlated discovery handles that format.
      return toolName === 'Agent' && toolInput.run_in_background === true;
    },

    extractTeammateNameFromEvent(event) {
      const teammateName = event.teammate_name;
      if (typeof teammateName === 'string') return teammateName;
      const agentType = event.agent_type;
      return typeof agentType === 'string' ? agentType : undefined;
    },

    extractTeammateSpawnFromToolResult(toolName, resultContent) {
      if (!TEAMMATE_SPAWN_TOOLS.has(toolName)) return null;
      const matches = [...toolResultText(resultContent).matchAll(AGENT_ID_RESULT_PATTERN)];
      if (matches.length !== 1) return null;
      const match = matches[0];
      return { teammateName: match[1], teamName: match[2] };
    },

    extractBackgroundAgentFromToolResult(toolName, resultContent) {
      const texts = toolResultTexts(resultContent);
      if (CLAUDE_SUBAGENT_TOOLS.has(toolName)) {
        if (!texts.some((text) => text.startsWith(ASYNC_LAUNCH_PREFIX))) return null;
        return { taskId: firstMatch(texts, ASYNC_LAUNCH_AGENT_ID) };
      }
      if (toolName === REVIVE_TOOL) {
        const taskId = firstMatch(texts, RESUMED_AGENT_ID);
        return taskId ? { taskId } : null;
      }
      return null;
    },

    readSpawnNotices,

    toolResultIds,

    spawnExecution(_toolName, input) {
      return spawnExecution(input);
    },

    namesTeammate(_toolName, input) {
      // A named spawn is a Teammate-to-be, unless it explicitly runs in the
      // foreground: then it is in-turn work whatever its name, a Sub-agent.
      return (
        typeof input.name === 'string' &&
        input.name.length > 0 &&
        (spawnExecution(input) === 'background' || spawnExecution(input) === 'unspecified')
      );
    },

    discoverTeammates(projectDir, leadSessionId, teamName) {
      return scoped(() => {
        const confirmed = implicit(projectDir, leadSessionId);
        const result: Array<{
          jsonlPath: string;
          teammateName: string;
          teamName?: string;
          sessionId?: string;
          toolUseId?: string;
          taskId?: string;
          description?: string;
          name?: string;
        }> = [];

        // Old-style: sidecar-tagged transcripts under <projectDir>/<leadSessionId>/subagents/.
        const dir = teammateDir(projectDir, leadSessionId);
        let entries: string[] = [];
        try {
          entries = fs.readdirSync(dir);
        } catch {
          // directory missing -> no old-style teammates
        }
        for (const entry of entries) {
          if (!entry.endsWith('.jsonl')) continue;
          const jsonlPath = path.join(dir, entry);
          const classified = scope!.classified.get(jsonlPath);
          if (
            classified === 'pending' ||
            classified === 'invalid' ||
            (classified === 'confirmed-non-team' && teamName !== undefined)
          )
            continue;
          const read = sidecar(jsonlPath);
          const meta = read.status === 'ready' ? read.meta : null;
          // Explicitly team-tagged sidecars only enter through the correlated path.
          // Untagged legacy/background sidecars keep their existing tool-id gate.
          if (
            !meta ||
            meta.teamName ||
            meta.taskKind === 'in_process_teammate' ||
            (confirmed && teamName !== undefined) ||
            typeof meta.agentType !== 'string'
          )
            continue;
          result.push({
            jsonlPath,
            teammateName: meta.agentType,
            toolUseId: meta.toolUseId,
            taskId: AGENT_TRANSCRIPT_NAME.exec(entry)?.[1],
            description: meta.description,
            name: meta.name,
          });
        }
        if (confirmed && (teamName === undefined || teamName === confirmed.teamName))
          result.push(...confirmed.entries);

        // New-style (implicit teams): teammates are independent TOP-LEVEL sessions in the
        // same project dir, every user/assistant record tagged teamName/agentName. Only
        // scannable once the lead's team is known.
        if (teamName) {
          let topLevel: string[] = [];
          try {
            topLevel = fs.readdirSync(projectDir);
          } catch {
            return result;
          }
          for (const entry of topLevel) {
            if (!SESSION_FILE_PATTERN.test(entry)) continue;
            const jsonlPath = path.join(projectDir, entry);
            if (jsonlPath === path.join(projectDir, `${leadSessionId}.jsonl`)) continue;
            const read = transcript(jsonlPath, true);
            if (read.status !== 'ready') continue;
            const meta = read.tags;
            if (!meta || meta.teamName !== teamName || !meta.agentName) continue;
            result.push({
              jsonlPath,
              teammateName: meta.agentName,
              sessionId: entry.slice(0, -'.jsonl'.length),
            });
          }
        }

        return result;
      });
    },

    getTeamMetadataForSession(jsonlPath) {
      return scoped(() => {
        // Historical tagged sessions need only their header; full recovery must
        // remain independent for untagged, correlated launches and restoration.
        const header = transcript(jsonlPath, true);
        if (header.status === 'ready' && header.tags) return header.tags;
        const read = transcript(jsonlPath);
        if (read.status !== 'ready') return null;
        if (read.tags) return read.tags; // historical tagged sessions retain their own identity
        const confirmed = implicit(path.dirname(jsonlPath), path.basename(jsonlPath, '.jsonl'));
        return confirmed ? { teamName: confirmed.teamName } : null;
      });
    },

    extractTeamMetadataFromRecord(record) {
      const teamName = record.teamName;
      if (typeof teamName !== 'string') return null;
      const agentName = record.agentName;
      return {
        teamName,
        agentName: typeof agentName === 'string' ? agentName : undefined,
      };
    },

    readTeamMembership(teamName, leadSessionId) {
      return scoped(() => {
        const read = config(teamName);
        if (read.status === 'missing') {
          const previous = scope!.absence.get(teamName);
          if (previous) return { status: previous };
          const status = missingRegistries.has(teamName) ? 'missing' : 'pending';
          missingRegistries.add(teamName);
          scope!.absence.set(teamName, status);
          return { status };
        }
        missingRegistries.delete(teamName);
        if (read.status !== 'ready') {
          if (read.status === 'invalid') diagnostics.warn('registry-rejected', teamName);
          return { status: read.status };
        }
        const data = read.data;
        const members = data.members as unknown[];
        const modern =
          data.leadAgentId === `team-lead@${teamName}` ||
          members.some(
            (m) => isRecord(m) && typeof m.agentId === 'string' && m.agentId.includes('@'),
          );
        const uuidSession =
          typeof data.leadSessionId === 'string' &&
          SESSION_FILE_PATTERN.test(`${data.leadSessionId}.jsonl`);
        // Removal-only compatibility: UUID harness identities additionally
        // require the historical session-<prefix> convention. Own-transcript
        // legacy proof is mandatory; neither condition authorizes admission.
        const provenHistorical =
          (legacyOwners.get(leadSessionId)?.has(teamName) ?? false) &&
          (!uuidSession || teamName === `session-${String(data.leadSessionId).slice(0, 8)}`);
        // Removal checks ownership, not the new-format admission schema. Older
        // registries may omit member ids/types or use tmux/independent backends.
        if (
          (data.name !== undefined && data.name !== teamName) ||
          (data.leadSessionId !== undefined &&
            (typeof data.leadSessionId !== 'string' || !data.leadSessionId)) ||
          (data.leadAgentId !== undefined &&
            (typeof data.leadAgentId !== 'string' || !data.leadAgentId)) ||
          (modern &&
            !provenHistorical &&
            (data.name !== teamName ||
              data.leadAgentId !== `team-lead@${teamName}` ||
              typeof data.leadSessionId !== 'string')) ||
          ((modern || uuidSession) && data.leadSessionId !== leadSessionId && !provenHistorical) ||
          (typeof data.leadAgentId === 'string' &&
            data.leadAgentId.includes('@') &&
            data.leadAgentId !== `team-lead@${teamName}`)
        ) {
          diagnostics.warn('registry-rejected', teamName);
          return { status: 'invalid' };
        }
        const names = new Set<string>();
        const active = new Set<string>();
        for (const m of members) {
          if (
            !isRecord(m) ||
            typeof m.name !== 'string' ||
            !m.name ||
            names.has(m.name) ||
            (m.isActive !== undefined && typeof m.isActive !== 'boolean') ||
            (m.agentId !== undefined && (typeof m.agentId !== 'string' || !m.agentId)) ||
            (typeof m.agentId === 'string' &&
              m.agentId.includes('@') &&
              m.agentId !== `${m.name}@${teamName}`)
          ) {
            diagnostics.warn('registry-rejected', teamName);
            return { status: 'invalid' };
          }
          names.add(m.name);
          if (m.isActive !== false) active.add(m.name);
        }
        return { status: 'ready', members: active };
      });
    },

    getTeamMembers(teamName) {
      return scoped(() => {
        const read = config(teamName);
        if (read.status !== 'ready') return null;
        return new Set(
          (read.data.members as unknown[]).flatMap((m) =>
            isRecord(m) && typeof m.name === 'string' && m.isActive !== false ? [m.name] : [],
          ),
        );
      });
    },
  };
}

export const claudeTeamProvider = createClaudeTeamProvider();
