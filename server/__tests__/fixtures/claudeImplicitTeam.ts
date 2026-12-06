import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

// Structural fields mirror the CEO's 2.1.33x observations. All UUIDs, task ids,
// descriptions, prompts, colors and content below are synthetic; no conversation
// or file from a real Claude session is used.
export const SYNTHETIC_LEAD = 'abcdef12-3456-4789-8abc-0123456789ab';
export const SYNTHETIC_TEAM = 'session-abcdef12';
export const SPECIALISTS = ['developer', 'security', 'qa'];
export function spawnCall(id: string, name: string, flag?: unknown) {
  return {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'tool_use',
          id,
          name: 'Agent',
          input: {
            description: `Synthetic ${name}`,
            name,
            subagent_type: 'general-purpose',
            prompt: 'Synthetic fixture work',
            ...(flag === undefined ? {} : { run_in_background: flag }),
          },
        },
      ],
    },
  };
}
export function spawnResult(id: string, taskId: string, isError = false) {
  return {
    type: 'user',
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: id,
          content: [{ type: 'text', text: `Synthetic successful launch\nagent_id: ${taskId}\n` }],
          ...(isError ? { is_error: true } : {}),
        },
      ],
    },
  };
}
export function appendRecords(file: string, ...records: unknown[]) {
  fs.appendFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
}
export function seedImplicitTeam(
  root: string,
  session = SYNTHETIC_LEAD,
  team = SYNTHETIC_TEAM,
  generation = 'first',
  flag?: unknown,
) {
  const project = path.join(root, 'project');
  fs.mkdirSync(project, { recursive: true });
  const leadFile = path.join(project, `${session}.jsonl`);
  if (!fs.existsSync(leadFile)) fs.writeFileSync(leadFile, '');
  const configPath = path.join(root, '.claude', 'teams', team, 'config.json');
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const config = {
    name: team,
    leadSessionId: session,
    leadAgentId: `team-lead@${team}`,
    members: ['team-lead', ...SPECIALISTS].map((name) => ({
      name,
      agentId: `${name}@${team}`,
      agentType: name === 'team-lead' ? 'team-lead' : 'general-purpose',
      backendType: 'in-process',
    })),
  };
  fs.writeFileSync(configPath, JSON.stringify(config));
  const sidecars = SPECIALISTS.map((name) => {
    const suffix = createHash('sha256')
      .update(`${session}/${team}/${generation}/${name}`)
      .digest('hex')
      .slice(0, 16);
    const taskId = `a${name}-${suffix}`;
    const toolId = `tool-${generation}-${name}`;
    const file = path.join(project, session, 'subagents', `agent-${taskId}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ type: 'assistant', message: { content: [] } }) + '\n');
    const metaPath = file.replace(/\.jsonl$/, '.meta.json');
    const meta = {
      agentType: name,
      isBuiltIn: false,
      description: `Synthetic ${name}`,
      name,
      spawnDepth: 0,
      requestShape: 'background',
      requestNonInteractive: true,
      model: 'synthetic-model',
      pickedEffortModel: 'synthetic-model',
      taskKind: 'in_process_teammate',
      teamName: team,
      color: 'blue',
      planModeRequired: false,
      spawnedAgentType: 'general-purpose',
      permissionMode: 'default',
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    const call = spawnCall(toolId, name, flag);
    const result = spawnResult(toolId, taskId);
    appendRecords(leadFile, call, result);
    return { taskId, toolId, file, metaPath, meta, call, result };
  });
  return { project, session, team, leadFile, configPath, config, sidecars };
}
