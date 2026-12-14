import type { Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { PNG } from 'pngjs';

import { expect, test } from '../../fixtures/standalone';
import { finishIntro } from '../../helpers/intro';
import { buildSeedLayout } from '../../helpers/layout-seed';
import {
  arrangeNextClaudeInvocation,
  claudeScenario,
  waitForClaudeHookSetup,
} from '../../helpers/mock-claude';
import { clickAddAgent, closeSettings, openSettings, settingsRow } from '../../helpers/webview';

/**
 * The Pixel Office MCP's whole loop in a browser: the user allows it in the
 * Intro, an agent launched from the office launches another with a first
 * message and messages it, and the office shows the sender walking over and
 * the words it sent in a Message dialog.
 *
 * The process boundary holds (e2e/README.md "Mocking model & rules"): the
 * agent's side of the wire is the mock claude's. Its scenario calls the MCP
 * tools the way Claude Code's HTTP MCP client would — with the endpoint and
 * per-agent token from the `--mcp-config` file the office launched it with
 * (`callOfficeMcp`), which nothing else in the test reads. The test only
 * clicks and asserts what the page shows.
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

interface CharacterTile {
  id: number;
  col: number;
  row: number;
}

async function characterTiles(page: Page): Promise<CharacterTile[]> {
  return await page.evaluate(() => {
    interface Hooks {
      getCharacters?: () => Array<{ id: number; col: number; row: number; isGreeter?: boolean }>;
    }
    const hooks = (window as { __pixelAgentsTestHooks?: Hooks }).__pixelAgentsTestHooks;
    return (hooks?.getCharacters?.() ?? [])
      .filter((ch) => !ch.isGreeter && ch.id > 0)
      .map(({ id, col, row }) => ({ id, col, row }));
  });
}

test.describe('Standalone / Pixel Office MCP', () => {
  // The agents run in the server's PTYs (POSIX only, as terminal.spec.ts).
  test.skip(process.platform === 'win32', 'PTY spawn of the .cmd mock shim is untested on Windows');
  test.use({
    standaloneOptions: {
      mockClaude: true,
      // Hooks answered long ago, the Pixel Office MCP never asked: the
      // Intro shows its step alone.
      seedConfig: { officeMcpConsent: undefined },
      seedLayout: twoSeatOffice(),
      // The mock reads its terminal like Claude Code's TUI and shows what is typed.
      hostEnv: { PIXEL_AGENTS_MOCK_STDIN: 'record' },
    },
  });

  test('an agent launches another with a first message and messages it; the office shows the walk and the gist @area:standalone', async ({
    page,
    standalone,
  }) => {
    test.setTimeout(120_000);
    const firstMessage = 'Review the README for typos';
    const text = 'The tests pass, ship it';
    const gist = 'Tests pass, ship it';

    // Consent in the Intro: without it no launch gets the MCP.
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await expect(dialog).toContainText('Pixel Office MCP');
    await finishIntro(dialog, { mcp: true });
    await waitForClaudeHookSetup(standalone.tmpHome);

    // The first agent: once running, it launches a helper with a first
    // message, reads the helper's screen, and messages it.
    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('office mcp sender')
        .at(1_000)
        .callOfficeMcp(
          'launch_agent',
          {
            directory: standalone.workspaceDir,
            first_message: firstMessage,
            gist: 'Review what I send you',
            nickname: 'reviewer',
          },
          { saveAs: 'launched' },
        )
        // The helper's screen settles (banner, prompt) before it is read.
        .at(1_000)
        .callOfficeMcp(
          'read_agent_terminal',
          { agent_id: '{{mcp.launched.agent_id}}' },
          { saveAs: 'screen', waitMs: 2_000 },
        )
        .at(1_000)
        .callOfficeMcp(
          'send_message',
          {
            to: ['{{mcp.launched.agent_id}}'],
            text,
            gist,
          },
          { saveAs: 'sent', waitMs: 3_000 },
        )
        .holdOpenFor(90_000)
        .build(),
    );
    // The helper it launches: it only shows its prompt and what is typed.
    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('office mcp helper').holdOpenFor(90_000).build(),
    );

    await clickAddAgent(page);
    await expect(page.getByTitle('Agent 1', { exact: true })).toBeVisible({ timeout: 15_000 });

    // The helper joins the office: its card carries the nickname, and its
    // terminal shows the first message it was started with.
    const helperCard = page.getByTitle('Agent 2 · reviewer', { exact: true });
    await expect(helperCard).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await characterTiles(page)).length, { timeout: 15_000 }).toBe(2);
    await helperCard.click();
    const helperTerminal = page.locator('.xterm:visible');
    await expect(helperTerminal).toContainText(`> ${firstMessage}`, { timeout: 15_000 });

    // The Message show: a dialog at the office's foot says who sent what to
    // whom, in the sender's gist (never the whole text), and the sender's character
    // walks over to the helper's.
    // (The launch's first message showed in one before it.)
    const messageDialog = page
      .locator('[data-testid="message-dialog"][data-from="1"]')
      .filter({ hasText: gist });
    await expect(messageDialog).toBeVisible({ timeout: 30_000 });
    await expect(messageDialog).toHaveAttribute('data-to', '2');
    await expect(messageDialog).toContainText(gist);
    await expect(messageDialog).not.toContainText(text);
    // Beside it (polled: the helper is idle, so it may still be taking a step
    // when the sender arrives; the stop re-aims after it).
    await expect
      .poll(
        async () => {
          const tiles = await characterTiles(page);
          const sender = tiles.find((ch) => ch.id === 1);
          const helper = tiles.find((ch) => ch.id === 2);
          if (!sender || !helper) return 'a character is missing';
          return Math.abs(sender.col - helper.col) + Math.abs(sender.row - helper.row);
        },
        { message: 'the sender stands beside the helper', timeout: 15_000 },
      )
      .toBe(1);

    // And the text reached the helper's terminal, tagged with who sent it.
    await expect(helperTerminal).toContainText(`agent 1] ${text}`, { timeout: 15_000 });
  });

  test('picture_layout: the open office draws the room and the agent gets the picture, whole or cropped, with a numbered grid @area:standalone', async ({
    page,
    standalone,
  }) => {
    test.setTimeout(90_000);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await finishIntro(dialog, { mcp: true });
    await waitForClaudeHookSetup(standalone.tmpHome);
    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('office mcp picture')
        .at(1_000)
        .callOfficeMcp('picture_layout', { grid: true })
        .at(3_000)
        .callOfficeMcp('get_layout', {})
        .at(4_000)
        .callOfficeMcp('picture_layout', { rect: { col: 2, row: 4, width: 1, height: 1 } })
        .holdOpenFor(60_000)
        .build(),
    );
    await clickAddAgent(page);
    const card = page.getByTitle('Agent 1', { exact: true });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.click();
    const terminal = page.locator('.xterm:visible');
    // 14x8 tiles plus a tile of headroom, at 4 pixels a sprite pixel, plus the grid's
    // 28-pixel margin for the numbers.
    await expect(terminal).toContainText('picture_layout → ok (image 924x604)', {
      timeout: 15_000,
    });
    // One tile (the west chair), at the same zoom, with no grid.
    await expect(terminal).toContainText('picture_layout → ok (image 64x128)', {
      timeout: 15_000,
    });

    // The whole office, drawn: floor, walls and characters, not one flat colour.
    const wholePng = fs.readFileSync(
      path.join(standalone.tmpHome, 'mcp-images', 'picture_layout-0.png'),
    );
    const whole = PNG.sync.read(wholePng);
    const colours = new Set<number>();
    for (let i = 0; i < whole.data.length; i += 4) colours.add(whole.data.readUInt32BE(i));
    expect(colours.size).toBeGreaterThan(20);
  });
});

test.describe('Standalone / Pixel Office MCP tool groups', () => {
  test.skip(process.platform === 'win32', 'PTY spawn of the .cmd mock shim is untested on Windows');
  // The MCP allowed long ago: no Intro step, Settings shows its groups.
  test.use({
    standaloneOptions: { mockClaude: true, seedConfig: { officeMcpConsent: 'granted' } },
  });

  test("a tool group set to Off in Settings is refused to an agent's call, while the other groups still answer @area:standalone", async ({
    page,
    standalone,
  }) => {
    test.setTimeout(90_000);
    const mcpPage = await openSettings(page, 'pixel-office-mcp');
    const layout = settingsRow(mcpPage, 'Layout');
    await expect(layout).toContainText('edit the layout');
    const off = layout.getByRole('radio', { name: 'Off', exact: true });
    await expect(layout.getByRole('radio', { name: 'Full', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await off.click();
    // The control follows the server's status, not the click.
    await expect(off).toHaveAttribute('aria-checked', 'true');
    // Set all reads no one level now.
    await expect(settingsRow(mcpPage, 'Set all').getByRole('radio', { checked: true })).toHaveCount(
      0,
    );
    await closeSettings(page);

    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('office mcp tool groups')
        .at(1_000)
        .callOfficeMcp('get_layout', {})
        .at(2_000)
        .callOfficeMcp('list_agents', {})
        .holdOpenFor(60_000)
        .build(),
    );
    await clickAddAgent(page);
    const card = page.getByTitle('Agent 1', { exact: true });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.click();
    const terminal = page.locator('.xterm:visible');
    await expect(terminal).toContainText('get_layout → error: get_layout is turned off', {
      timeout: 15_000,
    });
    await expect(terminal).toContainText('list_agents → ok', { timeout: 15_000 });
  });
  test("a tool switched off by hand inside its group makes the group read Custom and is refused to an agent's call, while its neighbours answer @area:standalone", async ({
    page,
    standalone,
  }) => {
    test.setTimeout(90_000);
    const mcpPage = await openSettings(page, 'pixel-office-mcp');
    const agents = settingsRow(mcpPage, 'Agents');
    const tools = agents.getByRole('group', { name: 'Agents tools' });
    await expect(tools).toHaveCount(0);
    // Tools sits on the levels' own line, at its right end.
    const toolsButton = agents.getByRole('button', { name: 'Tools' });
    const [levels, toolsBox, rowBox] = await Promise.all([
      agents.getByRole('radiogroup', { name: 'Agents' }).boundingBox(),
      toolsButton.boundingBox(),
      agents.boundingBox(),
    ]);
    expect(
      Math.abs(levels!.y + levels!.height / 2 - (toolsBox!.y + toolsBox!.height / 2)),
    ).toBeLessThan(4);
    expect(toolsBox!.x).toBeGreaterThan(levels!.x + levels!.width);
    expect(rowBox!.x + rowBox!.width - (toolsBox!.x + toolsBox!.width)).toBeLessThan(24);
    await toolsButton.click();
    // Each tool with whether it reads or changes, and its own switch.
    const listAgents = tools.getByRole('switch', { name: 'List agents' });
    await expect(listAgents).toHaveAttribute('aria-checked', 'true');
    await expect(
      tools.locator('[data-testid="settings-tool"][data-name="list_agents"]'),
    ).toContainText('Reads');
    await expect(
      tools.locator('[data-testid="settings-tool"][data-name="launch_agent"]'),
    ).toContainText('Changes');

    await listAgents.click();
    await expect(listAgents).toHaveAttribute('aria-checked', 'false');
    const custom = agents.getByRole('radio', { name: 'Custom', exact: true });
    await expect(custom).toHaveAttribute('aria-checked', 'true');
    await expect(agents.getByRole('radio', { name: 'Full', exact: true })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await closeSettings(page);

    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('office mcp tool by hand')
        .at(1_000)
        .callOfficeMcp('list_agents', {})
        .at(2_000)
        .callOfficeMcp('read_agent_terminal', {})
        .holdOpenFor(60_000)
        .build(),
    );
    await clickAddAgent(page);
    const card = page.getByTitle('Agent 1', { exact: true });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.click();
    const terminal = page.locator('.xterm:visible');
    await expect(terminal).toContainText('list_agents → error: list_agents is turned off', {
      timeout: 15_000,
    });
    await expect(terminal).toContainText('read_agent_terminal → ok', { timeout: 15_000 });

    // Choosing a level on the Custom group clears the hand switch.
    const again = await openSettings(page, 'pixel-office-mcp');
    const agentsAgain = settingsRow(again, 'Agents');
    await agentsAgain.getByRole('radio', { name: 'Full', exact: true }).click();
    await expect(agentsAgain.getByRole('radio', { name: 'Full', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(agentsAgain.getByRole('radio', { name: 'Custom', exact: true })).toHaveCount(0);
  });
});
