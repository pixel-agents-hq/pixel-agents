import { z } from 'zod';

import { noAgentReason } from '../officeOperations.js';
import { defineTool, ok, refuse } from '../tool.js';

export const readAgentTerminal = defineTool({
  name: 'read_agent_terminal',
  title: 'Read agent terminal',
  description:
    "Read an agent's terminal screen as text (the rows it shows right now), with its status. Read " +
    'it before you press keys in it with send_message, so you know what they answer. Agents without a ' +
    'terminal of this office (headless, adopted) give their status only, and so does every agent in ' +
    "an office whose terminals can't be read (VS Code). Defaults to your own terminal.",
  input: {
    agent_id: z.number().int().optional().describe('The agent to read (default: you).'),
  },
  group: 'agents',
  changes: false,
  uses: ['agents', 'messaging'],
  run: async ({ agent_id }, { office, target }) => {
    const id = target(agent_id);
    if (!office.agents.hasAgent(id)) return refuse(noAgentReason(id));
    const read = await office.messaging.readAgentTerminal(id);
    if (read.screen === null) {
      return ok({ agent_id: id, status: read.status, no_screen: read.noScreen });
    }
    return ok({
      agent_id: id,
      status: read.status,
      screen: read.screen,
    });
  },
});
