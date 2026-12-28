import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

import { BASH_COMMAND_DISPLAY_MAX_LENGTH } from '../../core/src/constants.js';
import { normalizeProjectPath } from '../../core/src/normalizeProjectPath.js';
import { claudeProvider } from '../src/providers/hook/claude/claude.js';
import { removeTempDir } from './helpers/removeTempDir.js';

describe('claudeProvider', () => {
  describe('identity', () => {
    it('has kind "hook"', () => {
      expect(claudeProvider.kind).toBe('hook');
    });
    it('has id "claude"', () => {
      expect(claudeProvider.id).toBe('claude');
    });
    it('has a displayName', () => {
      expect(claudeProvider.displayName).toBe('Claude Code');
    });
    it('has Task and Agent in subagentToolNames', () => {
      expect(claudeProvider.subagentToolNames.has('Task')).toBe(true);
      expect(claudeProvider.subagentToolNames.has('Agent')).toBe(true);
    });
    it('has reading tools Read/Grep/Glob/WebFetch/WebSearch', () => {
      for (const tool of ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch']) {
        expect(claudeProvider.readingTools.has(tool)).toBe(true);
      }
      expect(claudeProvider.readingTools.has('Edit')).toBe(false);
    });
    it('has protocolVersion 1', () => {
      expect(claudeProvider.protocolVersion).toBe(1);
    });
    it('has a linked TeamProvider', () => {
      expect(claudeProvider.team).toBeDefined();
      expect(claudeProvider.team?.providerId).toBe('claude');
    });
  });

  describe('getSessionDirs', () => {
    const sessionsOf = (p: string) =>
      path.join(os.homedir(), '.claude', 'projects', normalizeProjectPath(p));

    it('puts the symlink-resolved path first: the CLI files sessions under it', () => {
      const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pxl-dirs-')));
      const real = path.join(root, 'real');
      const link = path.join(root, 'link');
      fs.mkdirSync(real);
      fs.symlinkSync(real, link);
      expect(claudeProvider.getSessionDirs?.(link)).toEqual([sessionsOf(real), sessionsOf(link)]);
      expect(claudeProvider.getSessionDirs?.(real)).toEqual([sessionsOf(real)]);
    });

    it('keeps a path that does not exist as given', () => {
      const missing = path.join(os.tmpdir(), 'pxl-no-such-dir', 'x');
      expect(claudeProvider.getSessionDirs?.(missing)).toEqual([sessionsOf(missing)]);
    });
  });

  describe('normalizeHookEvent', () => {
    it('returns null when hook_event_name is missing', () => {
      expect(claudeProvider.normalizeHookEvent({ session_id: 'x' })).toBeNull();
    });
    it('returns null when session_id is missing', () => {
      expect(claudeProvider.normalizeHookEvent({ hook_event_name: 'Stop' })).toBeNull();
    });
    it('returns null for unknown hook event names', () => {
      expect(
        claudeProvider.normalizeHookEvent({
          hook_event_name: 'SomethingWeird',
          session_id: 'x',
        }),
      ).toBeNull();
    });

    it('normalizes PreToolUse with tool_name + tool_input', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PreToolUse',
        session_id: 'sess-1',
        tool_name: 'Read',
        tool_input: { file_path: '/foo.ts' },
      });
      expect(result?.sessionId).toBe('sess-1');
      expect(result?.event.kind).toBe('toolStart');
      if (result?.event.kind === 'toolStart') {
        expect(result.event.toolName).toBe('Read');
        expect(result.event.toolId.startsWith('hook-')).toBe(true);
        expect(result.event.input).toEqual({ file_path: '/foo.ts' });
        expect(result.event.runInBackground).toBe(false);
      }
    });

    it('PreToolUse sets runInBackground when tool_input.run_in_background=true', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PreToolUse',
        session_id: 'sess-1',
        tool_name: 'Agent',
        tool_input: { run_in_background: true },
      });
      if (result?.event.kind === 'toolStart') {
        expect(result.event.runInBackground).toBe(true);
      } else {
        expect.fail('expected toolStart');
      }
    });

    it('normalizes PostToolUse to toolEnd with sentinel toolId', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PostToolUse',
        session_id: 'sess-1',
      });
      expect(result?.event.kind).toBe('toolEnd');
    });

    it('PreToolUse and PostToolUse name the same row from tool_use_id', () => {
      const start = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PreToolUse',
        session_id: 'sess-1',
        tool_name: 'Bash',
        tool_input: {},
        tool_use_id: 'toolu_A',
      });
      const end = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PostToolUse',
        session_id: 'sess-1',
        tool_use_id: 'toolu_A',
      });
      expect(start?.event).toMatchObject({ kind: 'toolStart', toolId: 'hook-toolu_A' });
      expect(end?.event).toEqual({ kind: 'toolEnd', toolId: 'hook-toolu_A' });
    });

    it('PostToolUse without tool_use_id falls back to the sentinel', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PostToolUse',
        session_id: 'sess-1',
      });
      expect(result?.event).toEqual({ kind: 'toolEnd', toolId: 'current' });
    });

    it('normalizes PostToolUseFailure to toolEnd (same as PostToolUse)', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PostToolUseFailure',
        session_id: 'sess-1',
      });
      expect(result?.event.kind).toBe('toolEnd');
    });

    it('normalizes Stop to turnEnd without awaitingInput (Done, not waiting)', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'Stop',
        session_id: 'sess-1',
      });
      expect(result?.event.kind).toBe('turnEnd');
      if (result?.event.kind === 'turnEnd') {
        expect(result.event.awaitingInput).toBeFalsy();
      }
    });

    it('ignores UserPromptSubmit (no normalized kind yet)', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'UserPromptSubmit',
        session_id: 'sess-1',
      });
      expect(result).toBeNull();
    });

    it('normalizes SubagentStart with agent_type as toolName', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'SubagentStart',
        session_id: 'sess-1',
        agent_type: 'web-researcher',
      });
      expect(result?.event.kind).toBe('subagentStart');
      if (result?.event.kind === 'subagentStart') {
        expect(result.event.toolName).toBe('web-researcher');
        expect(result.event.toolId.startsWith('hook-sub-web-researcher-')).toBe(true);
      }
    });

    it('normalizes SubagentStop to subagentEnd', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'SubagentStop',
        session_id: 'sess-1',
      });
      expect(result?.event.kind).toBe('subagentEnd');
    });

    it('carries the stopped sub-agent transcript path on subagentEnd', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'SubagentStop',
        session_id: 'sess-1',
        agent_id: 'a123',
        agent_transcript_path: '/p/sess-1/subagents/agent-a123.jsonl',
      });
      expect(result?.event).toMatchObject({
        kind: 'subagentEnd',
        agentTranscriptPath: '/p/sess-1/subagents/agent-a123.jsonl',
      });
    });

    it('normalizes PermissionRequest to permissionRequest', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PermissionRequest',
        session_id: 'sess-1',
      });
      expect(result?.event.kind).toBe('permissionRequest');
    });

    it('normalizes Notification(permission_prompt) to permissionRequest', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'Notification',
        session_id: 'sess-1',
        notification_type: 'permission_prompt',
      });
      expect(result?.event.kind).toBe('permissionRequest');
    });

    it('ignores Notification(idle_prompt): it follows every finished turn, question or not', () => {
      expect(
        claudeProvider.normalizeHookEvent({
          hook_event_name: 'Notification',
          session_id: 'sess-1',
          notification_type: 'idle_prompt',
        }),
      ).toBeNull();
    });

    it("an AskUserQuestion's PermissionRequest is a question; a tool's is not", () => {
      const ask = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PermissionRequest',
        session_id: 'sess-1',
        tool_name: 'AskUserQuestion',
        tool_input: {},
      });
      const bash = claudeProvider.normalizeHookEvent({
        hook_event_name: 'PermissionRequest',
        session_id: 'sess-1',
        tool_name: 'Bash',
        tool_input: { command: 'ls' },
      });
      expect(ask?.event).toEqual({ kind: 'permissionRequest', question: true });
      expect(bash?.event).toEqual({ kind: 'permissionRequest' });
    });

    it('returns null for Notification with unknown type', () => {
      expect(
        claudeProvider.normalizeHookEvent({
          hook_event_name: 'Notification',
          session_id: 'sess-1',
          notification_type: 'other',
        }),
      ).toBeNull();
    });

    it('normalizes SessionStart with source + transcript_path + cwd', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'SessionStart',
        session_id: 'sess-1',
        source: 'startup',
        transcript_path: '/Users/x/.claude/projects/foo/sess-1.jsonl',
        cwd: '/Users/x/work',
      });
      expect(result?.event.kind).toBe('sessionStart');
      if (result?.event.kind === 'sessionStart') {
        expect(result.event.source).toBe('startup');
        expect(result.event.transcriptPath).toBe('/Users/x/.claude/projects/foo/sess-1.jsonl');
        expect(result.event.cwd).toBe('/Users/x/work');
      }
    });

    it('normalizes SessionEnd with reason', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'SessionEnd',
        session_id: 'sess-1',
        reason: 'clear',
      });
      expect(result?.event.kind).toBe('sessionEnd');
      if (result?.event.kind === 'sessionEnd') {
        expect(result.event.reason).toBe('clear');
      }
    });

    it('normalizes TeammateIdle to subagentTurnEnd with reason=idle', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'TeammateIdle',
        session_id: 'sess-1',
        agent_type: 'web-researcher',
      });
      expect(result?.event.kind).toBe('subagentTurnEnd');
      if (result?.event.kind === 'subagentTurnEnd') {
        expect(result.event.reason).toBe('idle');
      }
    });

    it('normalizes TaskCompleted to subagentTurnEnd with reason=completed', () => {
      const result = claudeProvider.normalizeHookEvent({
        hook_event_name: 'TaskCompleted',
        session_id: 'sess-1',
        subject: 'Code review',
      });
      expect(result?.event.kind).toBe('subagentTurnEnd');
      if (result?.event.kind === 'subagentTurnEnd') {
        expect(result.event.reason).toBe('completed');
      }
    });

    it('returns null for TaskCreated (informational only)', () => {
      expect(
        claudeProvider.normalizeHookEvent({
          hook_event_name: 'TaskCreated',
          session_id: 'sess-1',
          subject: 'Code review',
        }),
      ).toBeNull();
    });
  });

  describe('worktrees', () => {
    const convention = claudeProvider.worktrees!;

    it('keeps worktrees in .claude/worktrees', () => {
      expect(convention.folder).toEqual(['.claude', 'worktrees']);
    });

    it('names a session dir after its folder, as getSessionDirs files it', () => {
      const repo = '/Users/me/my_repo.v2';
      expect(convention.sessionDirName(repo)).toBe(normalizeProjectPath(repo));
      expect(convention.sessionDirName(repo)).toBe('-Users-me-my-repo-v2');
    });

    it("reads a worktree's name off its session dir, only for the repo named", () => {
      const repoDir = convention.sessionDirName('/Users/me/repo');
      const worktreeDir = convention.sessionDirName('/Users/me/repo/.claude/worktrees/fix_a.b');
      expect(convention.worktreeOfSessionDir(worktreeDir, repoDir)).toBe('fix-a-b');
      expect(convention.worktreeOfSessionDir(repoDir, repoDir)).toBeNull();
      expect(convention.worktreeOfSessionDir(`${repoDir}-src`, repoDir)).toBeNull();
      expect(convention.worktreeOfSessionDir(worktreeDir, '')).toBeNull();
    });

    it("reads the pid out of Claude Code's worktree lock reason", () => {
      expect(convention.lockHolder?.('claude session probe (pid 4242 start 1700000000)')).toBe(
        4242,
      );
    });

    it('names no process for a lock that carries no pid', () => {
      expect(convention.lockHolder?.('kept by hand')).toBeNull();
      expect(convention.lockHolder?.('')).toBeNull();
    });

    it('links the folders worktree.symlinkDirectories lists, user and project scope', () => {
      const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-symlink-dirs-'));
      const userSettings = path.join(os.homedir(), '.claude', 'settings.json');
      const before = fs.existsSync(userSettings) ? fs.readFileSync(userSettings) : null;
      try {
        const write = (file: string, dirs: unknown) => {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, JSON.stringify({ worktree: { symlinkDirectories: dirs } }));
        };
        write(userSettings, ['node_modules']);
        write(path.join(repo, '.claude', 'settings.json'), ['node_modules', '.venv']);
        write(path.join(repo, '.claude', 'settings.local.json'), ['vendor', 7]);
        expect(convention.symlinkDirectories?.(repo)).toEqual(['node_modules', '.venv', 'vendor']);
      } finally {
        removeTempDir(repo);
        if (before) fs.writeFileSync(userSettings, before);
        else fs.rmSync(userSettings, { force: true });
      }
    });
  });

  describe('formatToolStatus', () => {
    it('formats Read', () => {
      expect(claudeProvider.formatToolStatus('Read', { file_path: '/a/b.ts' })).toBe(
        'Reading b.ts',
      );
    });
    it('formats Task/Agent with description', () => {
      expect(claudeProvider.formatToolStatus('Task', { description: 'Code review' })).toBe(
        'Subtask: Code review',
      );
      expect(claudeProvider.formatToolStatus('Agent', { description: 'Research' })).toBe(
        'Subtask: Research',
      );
    });
    it('falls back to "Using X" for unknown tools', () => {
      expect(claudeProvider.formatToolStatus('FancyTool', {})).toBe('Using FancyTool');
    });
    it('handles undefined input', () => {
      expect(claudeProvider.formatToolStatus('Read', undefined)).toBe('Reading ');
    });

    // An MCP tool is addressed `mcp__<server>__<tool>`, and the server half is
    // the same for every tool it offers: left in, a clipped label reads alike
    // for all of them.
    it('names an MCP tool by its own name, not its server', () => {
      expect(claudeProvider.formatToolStatus('mcp__playwright__browser_click', {})).toBe(
        'Using browser_click',
      );
    });
    it('keeps a separator inside the tool name', () => {
      expect(claudeProvider.formatToolStatus('mcp__srv__read__file', {})).toBe('Using read__file');
    });
    it('leaves an address that is not server-and-tool alone', () => {
      expect(claudeProvider.formatToolStatus('mcp__server', {})).toBe('Using mcp__server');
      expect(claudeProvider.formatToolStatus('mcp__', {})).toBe('Using mcp__');
    });

    // `cd <somewhere> && <command>` is the common shape, and the path is both
    // the longest part and the one the office already shows beside the
    // activity — clipped, the command itself was what went missing.
    it('shows the command a leading cd hides', () => {
      expect(claudeProvider.formatToolStatus('Bash', { command: 'cd /srv/app && npm test' })).toBe(
        'Running: npm test',
      );
    });
    it('strips chained cds, a quoted path and a semicolon', () => {
      expect(claudeProvider.formatToolStatus('Bash', { command: 'cd /a && cd "/b c" && ls' })).toBe(
        'Running: ls',
      );
      expect(claudeProvider.formatToolStatus('Bash', { command: 'cd /a; ls' })).toBe('Running: ls');
    });
    it('keeps a command that is only a cd', () => {
      expect(claudeProvider.formatToolStatus('Bash', { command: 'cd /srv/app' })).toBe(
        'Running: cd /srv/app',
      );
    });
    it('leaves a command without a cd alone', () => {
      expect(claudeProvider.formatToolStatus('Bash', { command: 'npm test' })).toBe(
        'Running: npm test',
      );
    });
    // The clip now spends its budget on the command rather than the path.
    it('clips what is left, not the path that was dropped', () => {
      const long = 'a'.repeat(BASH_COMMAND_DISPLAY_MAX_LENGTH + 5);
      expect(
        claudeProvider.formatToolStatus('Bash', {
          command: `cd /a/very/long/path/that/goes/on/and/on && ${long}`,
        }),
      ).toBe(`Running: ${'a'.repeat(BASH_COMMAND_DISPLAY_MAX_LENGTH)}\u2026`);
    });
  });
});
