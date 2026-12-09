import { z } from 'zod';

import { MESSAGE_GIST_MAX_LENGTH } from '../../constants.js';
import { MESSAGE_KEYS } from '../officeOperations.js';
import { defineTool, ok, refuse } from '../tool.js';

export const sendMessage = defineTool({
  name: 'send_message',
  title: 'Send message',
  description:
    "Message other agents: type text into each one's terminal (Enter pressed after it unless " +
    '`submit` is false), or press named keys to answer a prompt, question or menu on its screen ' +
    '(read it first with read_agent_terminal, so you know what the keys answer). Text arrives ' +
    'tagged `[From <your nickname, else your character, else your Directory>, agent <your id>] `; ' +
    'keys go bare. Text typed into an agent that is mid-turn waits in its input until its turn ' +
    'ends. Each recipient is reported on its own (delivered, or refused and why). The office ' +
    'shows the Message to the user: your character walks over, and a dialog shows your text (or ' +
    `\`gist\`, at most ${MESSAGE_GIST_MAX_LENGTH} characters, for keys). An agent without a ` +
    'terminal of this office (headless, adopted) is reached only where your session and its ' +
    "own have their CLI's session messaging: it is reported `delivered: false` with " +
    '`send_with` (the tool of yours to send it with), `session_name` (its address) and ' +
    '`message_tag` (how to start your text); the office shows it as you send it. Keys always ' +
    "need the terminal. In an office whose terminals can't be read (VS Code): text only, " +
    'typed into agents that are done or active; keys are refused.',
  input: {
    to: z.array(z.number().int()).min(1).describe('The agents to message.'),
    text: z.string().min(1).optional().describe('Text to type. Exactly one of text / keys.'),
    keys: z
      .array(z.enum(MESSAGE_KEYS))
      .min(1)
      .optional()
      .describe('Named keys to press, in order. Exactly one of text / keys.'),
    submit: z
      .boolean()
      .optional()
      .describe('Press Enter after the text (default true). Text only.'),
    gist: z
      .string()
      .min(1)
      .max(MESSAGE_GIST_MAX_LENGTH)
      .describe(
        `What you said or answered, in at most ${MESSAGE_GIST_MAX_LENGTH} characters (shown for keys).`,
      ),
  },
  group: 'agents',
  changes: true,
  uses: ['messaging'],
  run: async ({ to, text, keys, submit, gist }, { caller, office }) => {
    if ((text === undefined) === (keys === undefined)) {
      return refuse('Give exactly one of `text` or `keys`.');
    }
    if (keys !== undefined && submit !== undefined) {
      return refuse('`submit` goes with `text` only: add "enter" to `keys` to press it.');
    }
    if (new Set(to).size !== to.length) {
      return refuse('`to` names an agent twice: list each recipient once.');
    }
    const deliveries = await office.messaging.sendMessage({
      from: caller,
      to,
      content: text !== undefined ? { text, submit: submit ?? true } : { keys: keys! },
    });
    // Shown: the recipients it reached. Text handed back is shown as its sender
    // sends it (messageShow.ts).
    const shown = deliveries.filter((d) => d.delivered).map((d) => d.id);
    if (shown.length > 0) {
      office.messaging.showMessage({
        fromId: caller,
        toIds: shown,
        gist,
        ...(text !== undefined ? { text } : {}),
      });
    }
    return ok({
      results: deliveries.map((d) =>
        d.delivered
          ? { agent_id: d.id, delivered: true }
          : {
              agent_id: d.id,
              delivered: false,
              reason: d.reason,
              ...(d.sendWith
                ? {
                    send_with: d.sendWith.tool,
                    session_name: d.sendWith.to,
                    message_tag: d.sendWith.tag,
                  }
                : {}),
            },
      ),
    });
  },
});
