import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import {
  enterEditMode,
  eraseTile,
  exitEditMode,
  type TestHooksWindow,
  TILE,
} from '../../helpers/editor';
import { sendHookEvent, sessionStartStartup } from '../../helpers/hooks';
import { buildSeedLayout } from '../../helpers/layout-seed';
import {
  closeAgentFromOverlay,
  expectOverlayCount,
  expectOverlayVisible,
} from '../../helpers/office';
import { openSettings, setSettings } from '../../helpers/webview';

/** Opens the layout editor's More menu (Export / Import Layout) and returns it. */
async function openLayoutFileMenu(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}

// The DebugView diagnostics block polls every 2s (see DebugView.tsx); allow a
// few polling rounds plus IPC/render slop.
const DIAGNOSTICS_POLL_TIMEOUT_MS = 15_000;
// onReloadAssets does its filesystem work after the externalAssetDirectoriesUpdated
// reply, so the re-broadcast lands slightly later than the dir-list update.
const ASSET_RELOAD_TIMEOUT_MS = 15_000;
// WebSocketTransport reconnects with capped exponential backoff (up to 4s);
// allow a couple of retry cycles for the state to settle both ways.
const CONNECTION_STATE_TIMEOUT_MS = 15_000;

test.describe('Standalone / UI', () => {
  test('closeAgent despawns the character @area:standalone', async ({ page, standalone }) => {
    await setSettings(page, {
      alwaysShowLabels: true,
      hooksEnabled: true,
      watchAllSessions: true,
      debugView: false,
    });
    await standalone.drainMessages();

    const sessionId = 'standalone-close-agent-session';
    const filePath = path.join(standalone.workspaceDir, 'close-agent.ts');

    await sendHookEvent(
      standalone.hookServerConfig,
      sessionStartStartup(sessionId, standalone.workspaceDir),
    );
    await sendHookEvent(standalone.hookServerConfig, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: filePath },
    });

    await expectOverlayCount(page, 1);
    await expectOverlayVisible(page, 'Reading close-agent.ts');
    await standalone.drainMessages();

    await closeAgentFromOverlay(page, { text: 'Reading close-agent.ts' });

    await expectOverlayCount(page, 0);
    const messages = await standalone.drainMessages();
    expect(messages.some((message) => message.type === 'agentClosed')).toBe(true);
  });

  test('Debug View renders JSONL diagnostics in standalone @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, {
      debugView: true,
      hooksEnabled: true,
      watchAllSessions: true,
      alwaysShowLabels: true,
    });

    const sessionId = 'standalone-debug-view-session';
    const filePath = path.join(standalone.workspaceDir, 'debug-view.ts');

    await sendHookEvent(
      standalone.hookServerConfig,
      sessionStartStartup(sessionId, standalone.workspaceDir),
    );
    await sendHookEvent(standalone.hookServerConfig, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: filePath },
    });

    // Presence of the diagnostics block (either branch) is the proof that the
    // agentDiagnostics reply reached the webview via transport.onMessage; do
    // not assert a specific jsonlExists branch (a hook-only session may or may
    // not have a materialized transcript file).
    await expect(page.getByText(/JSONL (connected|not found)/)).toBeVisible({
      timeout: DIAGNOSTICS_POLL_TIMEOUT_MS,
    });
  });

  test('adding an external asset directory triggers a live asset reload @area:standalone', async ({
    page,
    standalone,
  }) => {
    const modal = await openSettings(page, 'external-assets');
    await standalone.drainMessages();

    await modal
      .locator('input[placeholder="Absolute asset directory path"]')
      .fill(standalone.workspaceDir);
    await modal.getByRole('button', { name: 'Add', exact: true }).click();

    // getByTitle matches the title attribute literally; a raw CSS
    // [title="..."] selector would mis-parse the backslashes in a Windows path
    // as CSS escapes and never match its own title.
    await expect(modal.getByTitle(standalone.workspaceDir, { exact: true })).toBeVisible();

    // Light depth: prove the onReloadAssets re-broadcast fired, not a
    // character-count delta (no fixture PNGs staged in workspaceDir).
    await expect
      .poll(
        async () => {
          const messages = await standalone.drainMessages();
          return messages.some((message) => message.type === 'characterSpritesLoaded');
        },
        { timeout: ASSET_RELOAD_TIMEOUT_MS },
      )
      .toBe(true);
  });

  test("the layout editor's toolbar has Erase and More, More holding Export Layout and Import Layout @area:standalone", async ({
    page,
    standalone,
  }) => {
    await standalone.drainMessages();
    await enterEditMode(page.mainFrame());

    await expect(page.getByRole('button', { name: 'Erase', exact: true })).toBeVisible();
    const more = page.getByRole('button', { name: 'More', exact: true });
    await expect(more).toBeVisible();
    // Export and Import are in More's menu, not on the row.
    for (const name of ['Export Layout', 'Import Layout']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('menu')).toHaveCount(0);

    await more.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText(['Export Layout', 'Import Layout']);
    // It opens upward: its foot against More's top.
    const menuBox = await menu.boundingBox();
    const moreBox = await more.boundingBox();
    if (!menuBox || !moreBox) throw new Error('no boxes');
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(moreBox.y + 1);

    // More toggles it.
    await more.click();
    await expect(menu).toHaveCount(0);

    // Escape closes only the menu: the editor stays open...
    await more.click();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(more).toBeVisible();
    // ...where the next Escape is the editor's own (nothing selected: it closes).
    await page.keyboard.press('Escape');
    await expect(more).toHaveCount(0);
    await enterEditMode(page.mainFrame());

    // A press anywhere else closes it.
    await more.click();
    await expect(menu).toBeVisible();
    await page.getByRole('button', { name: 'Erase', exact: true }).click();
    await expect(menu).toHaveCount(0);

    // Erase keeps its active state while the tool is selected.
    const erase = page.getByRole('button', { name: 'Erase', exact: true });
    await expect(erase).toHaveClass(/border-accent/);

    // Gone from Settings.
    await exitEditMode(page.mainFrame());
    const modal = await openSettings(page, 'help');
    await expect(modal.getByRole('button', { name: 'Export Layout' })).toHaveCount(0);
    await expect(modal.getByRole('button', { name: 'Import Layout' })).toHaveCount(0);
  });

  test('browser Export Layout, through More, downloads the layout on screen, unsaved change included @area:standalone', async ({
    page,
    standalone,
  }) => {
    await standalone.drainMessages();
    const frame = page.mainFrame();
    await enterEditMode(frame);
    await page.getByRole('button', { name: 'Erase', exact: true }).click();

    const readTiles = () =>
      page.evaluate(() => (window as TestHooksWindow).__pixelAgentsTestHooks?.getTiles?.());
    await expect.poll(async () => (await readTiles())?.tiles.length ?? 0).toBeGreaterThan(0);
    const before = await readTiles();
    if (!before) throw new Error('no tiles');
    const index = before.tiles.findIndex((t) => t !== TILE.VOID && t !== TILE.WALL);
    expect(index).toBeGreaterThanOrEqual(0);
    await eraseTile(frame, index % before.cols, Math.floor(index / before.cols));
    // The change is on screen and unsaved.
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      openLayoutFileMenu(page).then((menu) =>
        menu.getByRole('menuitem', { name: 'Export Layout' }).click(),
      ),
    ]);
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(download.suggestedFilename()).toBe('pixel-agents-layout.json');
    const file = await download.path();
    const exported = JSON.parse(fs.readFileSync(file, 'utf-8')) as { tiles: number[] };
    expect(exported.tiles[index]).toBe(TILE.VOID);
    expect(before.tiles[index]).not.toBe(TILE.VOID);
  });

  test('browser Import Layout, through More, applies the chosen file @area:standalone', async ({
    page,
    standalone,
  }) => {
    await standalone.drainMessages();

    const uniqueLabel = `Imported Area ${Date.now().toString()}`;
    const layout = buildSeedLayout({
      areas: [{ label: uniqueLabel, color: '#4287f5' }],
      areaTiles: [{ col: 1, row: 1, label: uniqueLabel }],
    });
    const tmpFile = path.join(os.tmpdir(), `pixel-agents-import-${Date.now().toString()}.json`);
    fs.writeFileSync(tmpFile, JSON.stringify(layout));

    try {
      await enterEditMode(page.mainFrame());
      // More's Import Layout opens the browser's file picker; answer it the way
      // a user does. The menu is gone by then: the picker answers after it.
      const menu = await openLayoutFileMenu(page);
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        menu.getByRole('menuitem', { name: 'Import Layout' }).click(),
      ]);
      await expect(page.getByRole('menu')).toHaveCount(0);
      await chooser.setFiles(tmpFile);

      // saveLayout is client→server and unrecorded by drainMessages (Seam A),
      // so assert the applied OfficeState instead of the wire message.
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as TestHooksWindow).__pixelAgentsTestHooks?.getAreas?.() ?? [],
          ),
        )
        .toContainEqual({ label: uniqueLabel, color: '#4287f5' });
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  test('ConnectionIndicator appears when the WebSocket connection drops @area:standalone', async ({
    page,
    standalone,
  }) => {
    await standalone.drainMessages();

    // Settle wait before the negative assertion (office.ts wait-strategy
    // convention): give the runtime a chance to render the indicator wrongly
    // before checking absence.
    await page.waitForTimeout(500);
    await expect(page.getByText(/Reconnecting|Disconnected/)).toHaveCount(0);

    // Fallback for assumption A1: `page.context().setOffline(true)` does not
    // reliably close an already-open WebSocket on this Chromium build (verified
    // empirically — the indicator never appeared). Stopping the real host
    // process closes the socket from the server side instead.
    await standalone.stopHost();
    await expect(page.getByText(/Reconnecting|Disconnected/)).toBeVisible({
      timeout: CONNECTION_STATE_TIMEOUT_MS,
    });

    await standalone.startHost();
    await expect(page.getByText(/Reconnecting|Disconnected/)).toHaveCount(0, {
      timeout: CONNECTION_STATE_TIMEOUT_MS,
    });
  });

  test('in a narrow office the radio stands clear of the toolbar, every button hit where it is drawn @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    // Still the desktop shell (wider than the phone breakpoint), but with the
    // conversation sidebar open the office is too narrow for the radio beside
    // the toolbar: it used to cover the toolbar's buttons. It gives up its
    // visualizer and the tune's name instead, where it stands.
    await page.setViewportSize({ width: NARROW_DESKTOP_WIDTH_PX, height: 700 });
    const buttons = [
      page.getByRole('button', { name: 'New agent' }),
      page.getByRole('button', { name: 'Roster' }),
      page.getByRole('button', { name: 'Layout', exact: true }),
      page.getByRole('button', { name: 'Play music' }),
    ];
    for (const button of buttons) {
      await expect(button).toBeVisible();
      await expect
        .poll(() =>
          button.evaluate((el) => {
            const b = el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
          }),
        )
        .toBe(true);
    }
  });
});

// Above the phone breakpoint (768 px), below the whole radio's room beside the toolbar.
const NARROW_DESKTOP_WIDTH_PX = 780;
