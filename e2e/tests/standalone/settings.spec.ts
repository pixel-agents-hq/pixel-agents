import fs from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import {
  closeSettings,
  isSwitchOn,
  openSettings,
  openSettingsCategory,
  settingsRow,
  settingsSwitch,
  settingsWindow,
} from '../../helpers/webview';

/**
 * The Settings window in a browser: a side panel of categories beside the
 * chosen one's page where it fits, the list then the page (with Back) where
 * it does not. Its rows are switches, choices and actions, each with a
 * visible description; a change applies at once.
 */

/** The categories a standalone office shows, in order, with their titles. */
const CATEGORIES = [
  ['general', 'General'],
  ['agents', 'Agents'],
  ['claude-code', 'Claude Code'],
  ['pixel-office-mcp', 'Pixel Office MCP'],
  ['external-assets', 'External assets'],
  ['help', 'Help'],
] as const;

/** A row each category's page holds here. */
const A_ROW_OF: Record<(typeof CATEGORIES)[number][0], string> = {
  general: 'Sound Notifications',
  agents: 'Watch All Sessions',
  'claude-code': 'Instant Detection (Hooks)',
  'pixel-office-mcp': 'Pixel Office MCP',
  'external-assets': 'Add Asset Directory',
  help: 'Debug View',
};

/** The Pixel Office MCP answer recorded in config.json (absent = unanswered). */
function readOfficeMcpConsent(tmpHome: string): string | undefined {
  const configPath = path.join(tmpHome, '.pixel-agents', 'config.json');
  if (!fs.existsSync(configPath)) return undefined;
  return (JSON.parse(fs.readFileSync(configPath, 'utf8')) as { officeMcpConsent?: string })
    .officeMcpConsent;
}

/** The chime's moments, each a switch on General. */
const SOUND_MOMENTS = ['Turn Done', 'Waiting for Input', 'Permission Request'] as const;

/** The standalone office's sound setting in config.json (absent = never set). */
function readStandaloneSound(tmpHome: string): unknown {
  const configPath = path.join(tmpHome, '.pixel-agents', 'config.json');
  if (!fs.existsSync(configPath)) return undefined;
  return (JSON.parse(fs.readFileSync(configPath, 'utf8')) as { standalone?: { sound?: unknown } })
    .standalone?.sound;
}

type SoundLog = { __pixelAgentsTestHooks?: { playedSounds?: Array<{ moment?: string }> } };

async function clearPlayedSounds(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as SoundLog;
    if (w.__pixelAgentsTestHooks) w.__pixelAgentsTestHooks.playedSounds = [];
  });
}

/** How many times the volume slider's preview chime played. */
function playedPreviews(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      ((window as unknown as SoundLog).__pixelAgentsTestHooks?.playedSounds ?? []).filter(
        (s) => s.moment === 'preview',
      ).length,
  );
}

test.describe('Standalone / Settings window', () => {
  test('each category opens its page; Settings opens on General, then on the category left open @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const window = await openSettings(page);
    await expect(window).toHaveAttribute('data-form', 'side-panel');
    // The first time: General.
    await expect(window.getByTestId('settings-page-general')).toBeVisible();

    const entries = window
      .getByRole('navigation', { name: 'Settings categories' })
      .getByRole('button');
    await expect(entries).toHaveText(CATEGORIES.map(([, title]) => title));

    for (const [id, title] of CATEGORIES) {
      const categoryPage = await openSettingsCategory(window, id);
      await expect(categoryPage.getByRole('heading', { name: title })).toBeVisible();
      await expect(settingsRow(categoryPage, A_ROW_OF[id])).toBeVisible();
      // One page at a time.
      await expect(window.locator('[data-testid^="settings-page-"]')).toHaveCount(1);
    }

    // A description is visible text under its name, not a hover title.
    const agents = await openSettingsCategory(window, 'agents');
    await expect(settingsRow(agents, 'Watch All Sessions')).toContainText(
      "Bring in sessions started anywhere on this machine, not only in the office's folders.",
    );

    // Closed and opened again: back on Agents, the category left open.
    await closeSettings(page);
    await openSettings(page);
    await expect(settingsWindow(page).getByTestId('settings-page-agents')).toBeVisible();

    // Escape closes it, and so does a click outside it.
    await page.keyboard.press('Escape');
    await expect(settingsWindow(page)).toBeHidden();
    await openSettings(page);
    await page.mouse.click(5, 5);
    await expect(settingsWindow(page)).toBeHidden();
  });

  test('a switch changed in the window takes effect in the office at once @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const playMusic = page.getByRole('button', { name: 'Play music' });
    await expect(playMusic).toBeVisible();

    const general = await openSettings(page, 'general');
    const musicPlayer = settingsSwitch(general, 'Music Player');
    expect(await isSwitchOn(musicPlayer)).toBe(true);
    await musicPlayer.click();
    await expect(musicPlayer).toHaveAttribute('aria-checked', 'false');
    // No Save: the player is gone while the window is still open.
    await expect(playMusic).toHaveCount(0);

    // A click on the row's name works the switch too.
    await settingsRow(general, 'Music Player').getByText('Music Player', { exact: true }).click();
    await expect(musicPlayer).toHaveAttribute('aria-checked', 'true');
    await closeSettings(page);
    await expect(playMusic).toBeVisible();
  });

  test('the chime has a volume and a switch per moment under Sound Notifications, kept across a reload @area:standalone', async ({
    page,
    standalone,
  }) => {
    let general = await openSettings(page, 'general');
    const master = settingsSwitch(general, 'Sound Notifications');
    const volume = settingsRow(general, 'Chime Volume').getByRole('slider', {
      name: 'Chime Volume',
    });
    // An office that never set them: every moment on, at the original volume.
    expect(await isSwitchOn(master)).toBe(true);
    await expect(volume).toHaveValue('50');
    for (const moment of SOUND_MOMENTS) {
      expect(await isSwitchOn(settingsSwitch(general, moment))).toBe(true);
    }

    // Moving the volume plays the chime once, at the new volume, and saves it.
    await clearPlayedSounds(page);
    await volume.fill('80');
    await expect.poll(() => playedPreviews(page)).toBe(1);
    await settingsSwitch(general, 'Waiting for Input').click();
    await expect
      .poll(() => readStandaloneSound(standalone.tmpHome))
      .toEqual({ volume: 80, turnDone: true, waitingForInput: false, permissionRequest: true });

    // The master switch off: the moments and the volume do nothing, and say so.
    await master.click();
    await expect(master).toHaveAttribute('aria-checked', 'false');
    await expect(volume).toBeDisabled();
    for (const moment of SOUND_MOMENTS) {
      await expect(settingsSwitch(general, moment)).toHaveAttribute('aria-disabled', 'true');
    }
    await master.click();
    await expect(volume).toBeEnabled();

    await page.reload();
    general = await openSettings(page, 'general');
    await expect(
      settingsRow(general, 'Chime Volume').getByRole('slider', { name: 'Chime Volume' }),
    ).toHaveValue('80');
    await expect(settingsSwitch(general, 'Turn Done')).toHaveAttribute('aria-checked', 'true');
    await expect(settingsSwitch(general, 'Waiting for Input')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(settingsSwitch(general, 'Permission Request')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('a switch that needs confirmation shows its disclosure first and moves only when the server says @area:standalone', async ({
    page,
    standalone,
  }) => {
    // The fixture answered the Pixel Office MCP's ask with a decline.
    expect(readOfficeMcpConsent(standalone.tmpHome)).toBe('declined');
    const mcpPage = await openSettings(page, 'pixel-office-mcp');
    const mcp = settingsSwitch(mcpPage, 'Pixel Office MCP');
    expect(await isSwitchOn(mcp)).toBe(false);
    // Read-only shows only while the MCP is on.
    await expect(settingsRow(mcpPage, 'Read-only')).toHaveCount(0);

    // Cancelled: nothing is asked, the switch stays off.
    await mcp.click();
    const confirm = page.getByRole('button', { name: 'Allow', exact: true });
    await expect(confirm).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(mcp).toHaveAttribute('aria-checked', 'false');
    expect(readOfficeMcpConsent(standalone.tmpHome)).toBe('declined');

    // Escape closes the confirm alone, never the window under it.
    await mcp.click();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(settingsWindow(page)).toBeVisible();

    // Allowed: the server records it and the switch follows its status.
    await mcp.click();
    await confirm.click();
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('granted');
    await expect(mcp).toHaveAttribute('aria-checked', 'true');
    await expect(settingsRow(mcpPage, 'Read-only')).toBeVisible();

    // Off applies at once, with no confirm.
    await mcp.click();
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('declined');
    await expect(mcp).toHaveAttribute('aria-checked', 'false');
  });
});

const PHONE = { width: 390, height: 844 };

test.describe('Standalone / Settings window on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, standaloneOptions: { viewport: PHONE } });

  test('Settings fills the screen with the category list; a tap opens a page, Back returns to the list @area:mobile', async ({
    page,
    standalone,
  }) => {
    void standalone;
    await page.getByRole('button', { name: 'Menu', exact: true }).tap();
    await page
      .getByTestId('mobile-menu')
      .getByRole('button', { name: 'Settings', exact: true })
      .tap();

    const window = settingsWindow(page);
    await expect(window).toHaveAttribute('data-form', 'list');
    const box = await window.boundingBox();
    expect(box).toMatchObject({ x: 0, y: 0, width: PHONE.width, height: PHONE.height });
    // The list first, no page beside it.
    const entries = window
      .getByRole('navigation', { name: 'Settings categories' })
      .getByRole('button');
    await expect(entries).toHaveText(CATEGORIES.map(([, title]) => title));
    await expect(window.locator('[data-testid^="settings-page-"]')).toHaveCount(0);

    await window.getByTestId('settings-category-agents').tap();
    const agents = window.getByTestId('settings-page-agents');
    await expect(agents).toBeVisible();
    await expect(entries).toHaveCount(0);
    await expect(settingsRow(agents, 'Watch All Sessions')).toContainText(
      'Bring in sessions started anywhere on this machine',
    );

    await window.getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(agents).toHaveCount(0);
    await expect(entries).toHaveCount(CATEGORIES.length);

    // Another category, then the close button.
    await window.getByTestId('settings-category-help').tap();
    await expect(settingsRow(window, 'Debug View')).toBeVisible();
    await window.getByRole('button', { name: 'Close', exact: true }).tap();
    await expect(window).toBeHidden();
  });
});
