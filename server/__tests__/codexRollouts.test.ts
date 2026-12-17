import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAgentState } from '../src/agentState.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { originator } from '../src/providers/codex/launch.js';
import { CodexRollouts, RolloutReader } from '../src/providers/codex/rollouts.js';
import { removeTempDir } from './helpers/removeTempDir.js';

const line = (type: string, payload: unknown) => JSON.stringify({ type, payload }) + '\n';
const event = (type: string) => line('event_msg', { type });
const now = new Date(2026, 3, 8, 12).getTime();

describe('Codex rollouts', () => {
  let root: string;
  let day: string;
  let store: AgentStateStore;
  let watcher: CodexRollouts;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-rollouts-'));
    day = path.join(root, '2026', '04', '08');
    fs.mkdirSync(day, { recursive: true });
    store = new AgentStateStore();
    watcher = new CodexRollouts(store, root);
  });

  afterEach(() => {
    watcher.dispose();
    store.dispose();
    removeTempDir(root);
  });

  function launch(id: number) {
    const agent = createAgentState({
      id,
      sessionId: String(id),
      isExternal: false,
      providerId: 'codex',
      jsonlFile: 'pending',
      projectDir: root,
    });
    store.set(id, agent);
    return agent;
  }

  function write(id: string, origin: string, content: string, extra = {}) {
    const file = path.join(day, 'rollout-' + id + '.jsonl');
    fs.writeFileSync(
      file,
      line('session_meta', { originator: origin, id, cwd: root, ...extra }) + content,
    );
    return file;
  }

  it('separates concurrent launches, ignores subagents and only emits activity labels', async () => {
    const first = launch(1);
    const second = launch(2);
    const messages: unknown[] = [];
    store.on('broadcast', (m) => messages.push(m));
    const file = write(
      'a',
      originator('1'),
      event('task_started') +
        line('response_item', {
          type: 'function_call',
          call_id: 'a',
          name: 'exec_command',
          arguments: JSON.stringify({ cmd: 'cat secret.txt' }),
        }) +
        line('response_item', {
          type: 'custom_tool_call',
          call_id: 'b',
          name: 'apply_patch',
          input: 'secret',
        }),
    );
    write('b', originator('2'), event('task_complete'));
    write('c', originator('2'), event('task_started'), { source: { subagent: 'review' } });
    write('d', 'Codex Desktop', event('task_started'));
    await watcher.poll(now);
    expect(first.jsonlFile).toBe(file);
    expect(first.turnStatus).toBe('active');
    expect([...first.activeToolNames.values()]).toEqual(['Read', 'Edit']);
    expect(second.turnStatus).toBe('done');
    expect(store.size).toBe(2);
    expect(JSON.stringify(messages)).not.toContain('secret');
    const count = messages.length;
    await watcher.poll(now + 500);
    expect(messages).toHaveLength(count);
    fs.appendFileSync(
      file,
      line('response_item', { type: 'function_call_output', call_id: 'a' }) +
        line('event_msg', {
          type: 'token_count',
          info: { model_context_window: 1000, last_token_usage: { total_tokens: 250 } },
        }),
    );
    await watcher.poll(now + 1000);
    expect([...first.activeToolIds]).toEqual(['b']);
    expect(first.contextTokens).toBe(250);
    fs.appendFileSync(file, event('turn_aborted'));
    await watcher.poll(now + 2000);
    expect(first.turnStatus).toBe('done');
    expect(first.activeToolIds.size).toBe(0);
  });

  it('supports opt-in desktop sessions in the selected folder only', async () => {
    watcher.dispose();
    watcher = new CodexRollouts(store, root, root);
    const file = write('a', 'Codex Desktop', event('task_started'));
    write('b', 'cli', event('task_started'), { cwd: os.tmpdir() });
    fs.utimesSync(file, now / 1000, now / 1000);
    await watcher.poll(now);
    expect(store.size).toBe(1);
    expect(store.get(1)?.isExternal).toBe(true);
    store.delete(1);
    await watcher.poll(now + 2000);
    expect(store.size).toBe(0);
  });

  it('retains incomplete UTF-8 across polls and resets on truncation', async () => {
    const reader = new RolloutReader();
    const file = path.join(day, 'partial');
    const bytes = Buffer.from(line('message', '你好'));
    const split = bytes.indexOf('好') + 1;
    fs.writeFileSync(file, bytes.subarray(0, split));
    const result: unknown[] = [];
    const receive = (r: unknown) => result.push(r);
    let cursor = await reader.read(file, 0, receive);
    expect(result).toEqual([]);
    fs.appendFileSync(file, bytes.subarray(split));
    cursor = await reader.read(file, cursor, receive);
    expect(result).toEqual([{ type: 'message', payload: '你好' }]);
    fs.writeFileSync(file, '{}\n');
    await reader.read(file, cursor, receive);
    expect(result).toHaveLength(2);
  });
});
