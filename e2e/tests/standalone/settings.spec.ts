import fs from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import {
  closeSettings,
  isSwitchOn,
  openSettings,
  openSettingsCategory,
  settingsReadMore,
  settingsRow,
  settingsSwitch,
  settingsTerms,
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
  ['sound', 'Sound'],
  ['agents', 'Agents'],
  ['claude-code', 'Claude Code'],
  ['pixel-office-mcp', 'Pixel Office MCP'],
  ['external-assets', 'External assets'],
  ['help', 'Help'],
] as const;

/** A row each category's page holds here. */
const A_ROW_OF: Record<(typeof CATEGORIES)[number][0], string> = {
  general: 'Show Areas',
  sound: 'Sound Notifications',
  agents: 'Permission Mode',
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

/** The chime's moments, each a switch on Sound. */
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

    // Sound holds the radio's player and the chime; General the office's look.
    const rowNames = (scope: typeof window) =>
      scope
        .locator('[data-testid="settings-row"]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-name')));
    const soundPage = await openSettingsCategory(window, 'sound');
    expect(await rowNames(soundPage)).toEqual([
      'Music Player',
      'Sound Notifications',
      'Chime Volume',
      ...SOUND_MOMENTS,
    ]);
    // The rows Sound Notifications brings are set in under it; the two
    // switches stand at the page's edge.
    const leftOf = (name: string) =>
      settingsRow(soundPage, name).evaluate((row) => row.getBoundingClientRect().left);
    const edge = await leftOf('Sound Notifications');
    expect(await leftOf('Music Player')).toBe(edge);
    for (const name of ['Chime Volume', ...SOUND_MOMENTS]) {
      expect(await leftOf(name)).toBeGreaterThan(edge);
    }
    // (The default layout has Areas, and this office runs terminals, so some
    // of its agents can be headless.)
    const general = await openSettingsCategory(window, 'general');
    expect(await rowNames(general)).toEqual([
      'Watch All Sessions',
      'Display Headless as Ghosts',
      'Show Start Directory',
      'Show Areas',
    ]);
    // A description is visible text under its name, not a hover title.
    await expect(settingsRow(general, 'Watch All Sessions')).toContainText(
      "Bring in sessions started anywhere on this machine, not only in the office's folders.",
    );
    const agents = await openSettingsCategory(window, 'agents');
    expect(await rowNames(agents)).toEqual([
      'Permission Mode',
      'Save Sent Files To',
      'Always Show Labels',
    ]);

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

    const sound = await openSettings(page, 'sound');
    const musicPlayer = settingsSwitch(sound, 'Music Player');
    expect(await isSwitchOn(musicPlayer)).toBe(true);
    await musicPlayer.click();
    await expect(musicPlayer).toHaveAttribute('aria-checked', 'false');
    // No Save: the player is gone while the window is still open.
    await expect(playMusic).toHaveCount(0);

    // A click on the row's name works the switch too.
    await settingsRow(sound, 'Music Player').getByText('Music Player', { exact: true }).click();
    await expect(musicPlayer).toHaveAttribute('aria-checked', 'true');
    await closeSettings(page);
    await expect(playMusic).toBeVisible();
  });

  test('the chime has a volume and a switch per moment, shown only while Sound Notifications is on, kept across a reload @area:standalone', async ({
    page,
    standalone,
  }) => {
    let sound = await openSettings(page, 'sound');
    const master = settingsSwitch(sound, 'Sound Notifications');
    const volume = settingsRow(sound, 'Chime Volume').getByRole('slider', {
      name: 'Chime Volume',
    });
    // An office that never set them: every moment on, at the original volume.
    expect(await isSwitchOn(master)).toBe(true);
    await expect(volume).toHaveValue('50');
    for (const moment of SOUND_MOMENTS) {
      expect(await isSwitchOn(settingsSwitch(sound, moment))).toBe(true);
    }

    // Moving the volume plays the chime once, at the new volume, and saves it.
    await clearPlayedSounds(page);
    await volume.fill('80');
    await expect.poll(() => playedPreviews(page)).toBe(1);
    await settingsSwitch(sound, 'Waiting for Input').click();
    await expect
      .poll(() => readStandaloneSound(standalone.tmpHome))
      .toEqual({ volume: 80, turnDone: true, waitingForInput: false, permissionRequest: true });

    // The master switch off: the volume and the moments leave the page, and a
    // volume move still settling is saved as they go, with no chime.
    await clearPlayedSounds(page);
    await volume.fill('70');
    await master.click();
    await expect(master).toHaveAttribute('aria-checked', 'false');
    await expect(settingsRow(sound, 'Chime Volume')).toHaveCount(0);
    for (const moment of SOUND_MOMENTS) {
      await expect(settingsRow(sound, moment)).toHaveCount(0);
    }
    await expect
      .poll(() => readStandaloneSound(standalone.tmpHome))
      .toEqual({ volume: 70, turnDone: true, waitingForInput: false, permissionRequest: true });
    expect(await playedPreviews(page)).toBe(0);
    // On again: they come back holding what they held.
    await master.click();
    await expect(volume).toHaveValue('70');
    expect(await isSwitchOn(settingsSwitch(sound, 'Waiting for Input'))).toBe(false);
    await volume.fill('80');
    await expect.poll(() => playedPreviews(page)).toBe(1);

    await page.reload();
    sound = await openSettings(page, 'sound');
    await expect(
      settingsRow(sound, 'Chime Volume').getByRole('slider', { name: 'Chime Volume' }),
    ).toHaveValue('80');
    await expect(settingsSwitch(sound, 'Turn Done')).toHaveAttribute('aria-checked', 'true');
    await expect(settingsSwitch(sound, 'Waiting for Input')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(settingsSwitch(sound, 'Permission Request')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('a switch that grants something turns on at once, its terms behind Read more, and moves only when the server says @area:standalone', async ({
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

    // Read more shows the server's terms, to read and close: nothing is asked.
    await settingsReadMore(mcpPage, 'Pixel Office MCP').click();
    const terms = settingsTerms(page);
    await expect(terms).toBeVisible();
    await expect(page.getByText('Agents that use the office', { exact: true })).toBeVisible();
    await expect(terms).toContainText('Nothing is written to ~/.claude');
    await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0);
    // Escape closes the terms alone, never the window under it.
    await page.keyboard.press('Escape');
    await expect(terms).toBeHidden();
    await expect(settingsWindow(page)).toBeVisible();
    await expect(mcp).toHaveAttribute('aria-checked', 'false');
    expect(readOfficeMcpConsent(standalone.tmpHome)).toBe('declined');

    // On at once, no dialog: the server records it and the switch follows its status.
    await mcp.click();
    await expect(terms).toBeHidden();
    await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0);
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('granted');
    await expect(mcp).toHaveAttribute('aria-checked', 'true');
    await expect(settingsRow(mcpPage, 'Read-only')).toBeVisible();

    // Off applies at once too.
    await mcp.click();
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('declined');
    await expect(mcp).toHaveAttribute('aria-checked', 'false');
  });

  test('Usage Bars turns on at once, its terms behind Read more @area:standalone', async ({
    page,
    standalone,
  }) => {
    const settingsPath = path.join(standalone.tmpHome, '.claude', 'settings.json');
    const statusLine = (): string | undefined => {
      if (!fs.existsSync(settingsPath)) return undefined;
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as {
        statusLine?: { command?: string };
      };
      return parsed.statusLine?.command;
    };
    const providerPage = await openSettings(page, 'claude-code');
    const usage = settingsSwitch(providerPage, 'Usage Bars');
    expect(await isSwitchOn(usage)).toBe(false);

    await settingsReadMore(providerPage, 'Usage Bars').click();
    const terms = settingsTerms(page);
    await expect(terms).toContainText('wraps your status line in ~/.claude/settings.json');
    await page.keyboard.press('Escape');
    await expect(terms).toBeHidden();
    expect(statusLine()).toBeUndefined();

    await usage.click();
    await expect(terms).toBeHidden();
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0);
    await expect.poll(statusLine, { timeout: 15_000 }).toContain('claude-statusline.js');
    await expect(usage).toHaveAttribute('aria-checked', 'true');

    await usage.click();
    await expect.poll(statusLine, { timeout: 15_000 }).toBeUndefined();
    await expect(usage).toHaveAttribute('aria-checked', 'false');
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
    await expect(settingsRow(agents, 'Permission Mode')).toContainText(
      'How much the agents launched from the office ask before they act.',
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
