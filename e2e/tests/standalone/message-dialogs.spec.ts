import type { Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import { preToolUseBash } from '../../helpers/hooks';
import { finishIntro } from '../../helpers/intro';
import { buildSeedLayout } from '../../helpers/layout-seed';
import {
  arrangeNextClaudeInvocation,
  type ClaudeMockScenarioBuilder,
  claudeScenario,
  waitForClaudeHookSetup,
} from '../../helpers/mock-claude';
import { clickAddAgent } from '../../helpers/webview';

/**
 * Messages between agents as the office shows them: a dialog at the office's
 * foot (the Intro's box) naming the sender and the recipient by face and
 * name, with the words typed out, while the sender's character walks over.
 * One test per way a Message goes: typed into an idle agent, typed into a
 * busy one, keys answering a question on the recipient's screen, and the
 * CLI's own session messaging (Claude's SendMessage, read off the sender's
 * transcript).
 *
 * The process boundary holds (e2e/README.md): both agents are mock claudes,
 * and the sender calls the Pixel Office MCP with its own --mcp-config, or
 * writes the SendMessage call into its own transcript, as Claude Code does.
 */

/** Two seats nine tiles apart on an open floor, so a Message is a real walk. */
function twoSeatOffice(): Record<string, unknown> {
  const layout = buildSeedLayout({ cols: 14, rows: 8 });
  layout.furniture = [
    { uid: 'seat-west', type: 'WOODEN_CHAIR_SIDE', col: 2, row: 4 },
    { uid: 'seat-east', type: 'WOODEN_CHAIR_SIDE:left', col: 11, row: 4 },
  ];
  return layout;
}

/** When the sender acts, from its own start: the recipient has joined by then. */
const SEND_AT_MS = 7_000;

/** Launch the sender (agent 1), then the recipient (agent 2), from the + button. */
async function launchPair(
  page: Page,
  tmpHome: string,
  sender: ClaudeMockScenarioBuilder,
  recipient: ClaudeMockScenarioBuilder,
): Promise<void> {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await finishIntro(dialog, { mcp: true });
  await waitForClaudeHookSetup(tmpHome);
  await arrangeNextClaudeInvocation(tmpHome, sender.holdOpenFor(90_000).build());
  await arrangeNextClaudeInvocation(tmpHome, recipient.holdOpenFor(90_000).build());
  await clickAddAgent(page);
  await expect(page.getByTitle('Agent 1', { exact: true })).toBeVisible({ timeout: 15_000 });
  await clickAddAgent(page);
  await expect(page.getByTitle('Agent 2', { exact: true })).toBeVisible({ timeout: 15_000 });
  // The whole office in view, and the pointer off it: a dialog under the
  // pointer would be held by the hover.
  await page.getByRole('button', { name: 'Hide terminal' }).click();
  await page.mouse.move(1275, 450);
}

/** The one Message dialog, from agent 1 to agent 2. */
function messageDialog(page: Page) {
  return page.locator('[data-testid="message-dialog"][data-from="1"][data-to="2"]');
}

/** An assistant record calling one tool, as Claude Code writes it. */
function toolUse(id: string, name: string, input: Record<string, unknown>) {
  return {
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
  };
}

// Recorded at the viewport's size, so the videos show the dialog's pixels whole.
test.use({ video: { mode: 'on', size: { width: 1280, height: 800 } } });

test.describe('Standalone / Message dialogs', () => {
  test.skip(process.platform === 'win32', 'PTY spawn of the .cmd mock shim is untested on Windows');
  test.use({
    standaloneOptions: {
      mockClaude: true,
      seedConfig: { officeMcpConsent: undefined },
      seedLayout: twoSeatOffice(),
      hostEnv: { PIXEL_AGENTS_MOCK_STDIN: 'record' },
    },
  });

  test('a Message typed into an idle agent shows in a dialog for 8 s, held while hovered @area:standalone', async ({
    page,
    standalone,
  }, testInfo) => {
    test.setTimeout(120_000);
    const text =
      'The parser tests pass now. Can you review the diff in src/parser.ts before I merge?';
    await launchPair(
      page,
      standalone.tmpHome,
      claudeScenario('sender')
        .at(SEND_AT_MS)
        .callOfficeMcp('send_message', { to: [2], text, gist: 'Review the parser diff' }),
      claudeScenario('recipient'),
    );

    // The dialog shows the gist, never the whole text.
    const box = messageDialog(page);
    await expect(box).toBeVisible({ timeout: 30_000 });
    await expect(box).toContainText('Review the parser diff');
    await expect(box).not.toContainText(text);
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: testInfo.outputPath('idle.png') });

    // Hovered past its 8 s, it stays; it goes a second after the pointer leaves.
    await box.hover();
    await page.waitForTimeout(9_000);
    await expect(box).toBeVisible();
    await page.mouse.move(10, 10);
    await expect(box).toBeVisible();
    await expect(box).toBeHidden({ timeout: 3_000 });

    // The text reached the recipient's terminal, tagged with who sent it.
    await page.getByTitle('Agent 2', { exact: true }).click();
    await expect(page.locator('.xterm:visible')).toContainText(`agent 1] ${text}`, {
      timeout: 15_000,
    });
  });

  test('a Message typed into a busy agent is delivered and shown; a click dismisses the dialog @area:standalone', async ({
    page,
    standalone,
  }, testInfo) => {
    test.setTimeout(120_000);
    const text = "Heads up: I'm renaming parseLine to parseRecord. Rebase once your test run ends.";
    await launchPair(
      page,
      standalone.tmpHome,
      claudeScenario('sender')
        .at(SEND_AT_MS)
        .callOfficeMcp('send_message', { to: [2], text, gist: 'Renaming parseLine' }),
      // The recipient is mid-turn, running its tests, when the Message comes.
      claudeScenario('recipient')
        .at(1_000)
        .appendJsonl(toolUse('toolu_tests', 'Bash', { command: 'npm test' }))
        .at(1_000)
        .emitHook(preToolUseBash('{{sessionId}}', 'npm test') as Record<string, unknown>),
    );

    const box = messageDialog(page);
    await expect(box).toBeVisible({ timeout: 30_000 });
    await expect(box).toContainText('Renaming parseLine');
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: testInfo.outputPath('busy.png') });
    await page.waitForTimeout(1_500);
    await box.click();
    await expect(box).toBeHidden();

    await page.getByTitle('Agent 2', { exact: true }).click();
    await expect(page.locator('.xterm:visible')).toContainText(`agent 1] ${text}`, {
      timeout: 15_000,
    });
    await page.waitForTimeout(2_000);
  });

  test('keys answering a question on the recipient screen show the sender gist @area:standalone', async ({
    page,
    standalone,
  }, testInfo) => {
    test.setTimeout(120_000);
    const gist = 'Answered: Postgres for the cache';
    await launchPair(
      page,
      standalone.tmpHome,
      claudeScenario('sender')
        .at(SEND_AT_MS)
        .callOfficeMcp('read_agent_terminal', { agent_id: 2 }, { saveAs: 'screen' })
        .at(SEND_AT_MS + 500)
        .callOfficeMcp('send_message', { to: [2], keys: ['down', 'enter'], gist }),
      // The recipient asked its user a question (AskUserQuestion).
      claudeScenario('recipient')
        .at(1_000)
        .appendJsonl(
          toolUse('toolu_ask', 'AskUserQuestion', {
            questions: [
              {
                question: 'Which database should the cache use?',
                options: [{ label: 'SQLite' }, { label: 'Postgres' }],
              },
            ],
          }),
        )
        .at(1_000)
        .emitHook({
          session_id: '{{sessionId}}',
          hook_event_name: 'PreToolUse',
          tool_name: 'AskUserQuestion',
          tool_input: { questions: [] },
        }),
    );

    const box = messageDialog(page);
    await expect(box).toBeVisible({ timeout: 30_000 });
    await expect(box).toContainText(gist);
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: testInfo.outputPath('answer.png') });
    await expect(box).toBeHidden({ timeout: 12_000 });
  });

  test("a message sent with the CLI's own session messaging shows the same way @area:standalone", async ({
    page,
    standalone,
  }, testInfo) => {
    test.setTimeout(120_000);
    const message =
      'Parser review is done: two nits in parseRecord, both inline. Nothing blocking, merge when ready.';
    await launchPair(
      page,
      standalone.tmpHome,
      // The sender calls SendMessage, addressing the recipient's session by name.
      claudeScenario('sender')
        .at(SEND_AT_MS)
        .appendJsonl(
          toolUse('toolu_send', 'SendMessage', {
            to: 'parser-review',
            summary: 'Parser review done',
            message,
          }),
        ),
      // The recipient's CLI keeps its session record, as Claude Code does,
      // listing it for its peers as `parser-review` with an inbox.
      claudeScenario('recipient').at(500).writeJson('{{home}}/.claude/sessions/{{pid}}.json', {
        pid: '{{pid}}',
        sessionId: '{{sessionId}}',
        name: 'parser-review',
        messagingSocketPath: '{{home}}/inbox-{{pid}}.sock',
        updatedAt: 1,
      }),
    );

    const box = messageDialog(page);
    await expect(box).toBeVisible({ timeout: 30_000 });
    await expect(box).toContainText('Parser review done');
    await expect(box).not.toContainText(message);
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: testInfo.outputPath('native.png') });
    await expect(box).toBeHidden({ timeout: 12_000 });
  });

  test('an agent launching another walks to its seat; it appears as the launcher arrives, and its gist of the first message shows @area:standalone', async ({
    page,
    standalone,
  }, testInfo) => {
    test.setTimeout(120_000);
    const firstMessage =
      'Write tests for parseRecord: empty lines, quoted commas, a trailing newline.';
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await finishIntro(dialog, { mcp: true });
    await waitForClaudeHookSetup(standalone.tmpHome);
    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('launcher')
        .at(4_000)
        .callOfficeMcp('launch_agent', {
          directory: standalone.workspaceDir,
          first_message: firstMessage,
          gist: 'Tests for parseRecord',
          nickname: 'tests',
        })
        .holdOpenFor(90_000)
        .build(),
    );
    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('launched').holdOpenFor(90_000).build(),
    );
    await clickAddAgent(page);
    await expect(page.getByTitle('Agent 1', { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Hide terminal' }).click();
    await page.mouse.move(1275, 450);

    // The new agent joins (its card) while its character waits, unseen, for
    // the launcher to reach its seat.
    const spawnHeld = () =>
      page.evaluate(() => {
        interface Hooks {
          getCharacters?: () => Array<{ id: number; spawnHeld?: boolean }>;
        }
        const hooks = (window as { __pixelAgentsTestHooks?: Hooks }).__pixelAgentsTestHooks;
        return hooks?.getCharacters?.().find((ch) => ch.id === 2)?.spawnHeld ?? null;
      });
    await expect.poll(spawnHeld, { timeout: 30_000 }).toBe(true);
    // (Its launch opened its terminal: the office back in full view.)
    const hide = page.getByRole('button', { name: 'Hide terminal' });
    if (await hide.isVisible()) await hide.click();
    await page.mouse.move(1275, 450);
    const box = messageDialog(page);
    await expect(box).toBeHidden();

    // The launcher arrives: the character appears and the first message shows.
    await expect(box).toBeVisible({ timeout: 15_000 });
    await expect(box).toContainText('Tests for parseRecord');
    await expect(box).not.toContainText(firstMessage);
    expect(await spawnHeld()).toBeFalsy();
    await page.waitForTimeout(1_500);
    await page.screenshot({ path: testInfo.outputPath('launch.png') });
    await expect(box).toBeHidden({ timeout: 12_000 });
    await page.waitForTimeout(3_000);
  });
});
