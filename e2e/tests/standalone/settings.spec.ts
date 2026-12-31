import fs from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import { advanceIntroToChoices } from '../../helpers/intro';
import {
  closeSettings,
  isSwitchOn,
  openSettings,
  openSettingsCategory,
  rangeThumbAt,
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
  ['agent-labels', 'Labels'],
  ['claude-code', 'Claude Code'],
  ['pixel-office-mcp', 'Pixel Office MCP'],
  ['external-assets', 'External assets'],
  ['help', 'Help'],
  ['about', 'About'],
] as const;

type CategoryId = (typeof CATEGORIES)[number][0];

/** A row each category's page holds here (About is not a page of rows). */
const A_ROW_OF: Record<Exclude<CategoryId, 'about'>, string> = {
  general: 'Show Areas',
  sound: 'Sound Notifications',
  agents: 'Permission Mode',
  'agent-labels': 'Label Size',
  'claude-code': 'Instant Detection (Hooks)',
  'pixel-office-mcp': 'Pixel Office MCP',
  'external-assets': 'Link Asset',
  help: 'Debug View',
};

/** A page titled other than its entry: Labels, under Agents, is the Agent Labels page. */
const PAGE_TITLE: Partial<Record<(typeof CATEGORIES)[number][0], string>> = {
  'agent-labels': 'Agent Labels',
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

/** Longer than a keyboard move takes to settle (SOUND_VOLUME_SETTLE_MS, 250). */
const HELD_REST_MS = 700;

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

    // Labels is Agents' sub-category: listed right after it, marked as its child.
    for (const [id] of CATEGORIES) {
      const entry = window.getByTestId(`settings-category-${id}`);
      if (id === 'agent-labels') await expect(entry).toHaveAttribute('data-parent', 'agents');
      else await expect(entry).not.toHaveAttribute('data-parent');
    }

    for (const [id, title] of CATEGORIES) {
      const categoryPage = await openSettingsCategory(window, id);
      if (id === 'about') {
        // About's heading is the project's wordmark; the page is still named About.
        await expect(categoryPage).toHaveAccessibleName('About');
        await expect(categoryPage.getByRole('heading', { name: 'Pixel Agents' })).toBeVisible();
        await expect(categoryPage.getByRole('heading', { name: 'About' })).toHaveCount(0);
      } else {
        await expect(
          categoryPage.getByRole('heading', { name: PAGE_TITLE[id] ?? title, exact: true }),
        ).toBeVisible();
        await expect(settingsRow(categoryPage, A_ROW_OF[id])).toBeVisible();
      }
      // Only the chosen entry is lit (Agents is not while Labels is chosen).
      await expect(window.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(window.getByTestId(`settings-category-${id}`)).toHaveAttribute(
        'aria-current',
        'page',
      );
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
      'Seat Sub-agents at PCs',
      'Show Start Directory',
      'Show Areas',
    ]);
    // A description is visible text under its name, not a hover title.
    await expect(settingsRow(general, 'Watch All Sessions')).toContainText(
      "Bring in sessions started anywhere on this machine, not only in the office's folders.",
    );
    const agents = await openSettingsCategory(window, 'agents');
    expect(await rowNames(agents)).toEqual(['Permission Mode', 'Save Sent Files To']);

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

  test('Seat Sub-agents at PCs is off by default, and once on is kept across a reload @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const name = 'Seat Sub-agents at PCs';
    const seats = settingsSwitch(await openSettings(page, 'general'), name);
    expect(await isSwitchOn(seats)).toBe(false);
    await seats.click();
    await expect(seats).toHaveAttribute('aria-checked', 'true');

    await page.reload();
    const again = settingsSwitch(await openSettings(page, 'general'), name);
    await expect(again).toHaveAttribute('aria-checked', 'true');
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
    // The tool groups show only while the MCP is on.
    await expect(settingsRow(mcpPage, 'Set all')).toHaveCount(0);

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
    await expect(settingsRow(mcpPage, 'Set all')).toBeVisible();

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

  test('the volume slider chimes once when a drag lets go, never while it is held @area:standalone', async ({
    page,
    standalone,
  }) => {
    const sound = await openSettings(page, 'sound');
    const volume = settingsRow(sound, 'Chime Volume').getByRole('slider', {
      name: 'Chime Volume',
    });
    await expect(volume).toHaveValue('50');
    await expect.poll(() => readStandaloneSound(standalone.tmpHome)).toMatchObject({ volume: 50 });
    // Pressed on the thumb once the window has popped in, then dragged in small steps.
    const at = await rangeThumbAt(volume);

    await clearPlayedSounds(page);
    await page.mouse.move(...at(50));
    await page.mouse.down();
    await page.mouse.move(...at(70), { steps: 10 });
    await expect.poll(async () => Number(await volume.inputValue())).toBeGreaterThan(60);
    // The hand rests mid-drag, well past the time a keyboard move settles in: no chime, nothing saved.
    await page.waitForTimeout(HELD_REST_MS);
    expect(await playedPreviews(page)).toBe(0);
    expect(readStandaloneSound(standalone.tmpHome)).toMatchObject({ volume: 50 });
    await page.mouse.move(...at(90), { steps: 10 });
    await page.waitForTimeout(HELD_REST_MS);
    expect(await playedPreviews(page)).toBe(0);

    // Letting go: one chime, and the volume it ended on is saved.
    await page.mouse.up();
    await expect.poll(() => playedPreviews(page)).toBe(1);
    const ended = Number(await volume.inputValue());
    expect(ended).toBeGreaterThan(80);
    await expect
      .poll(() => readStandaloneSound(standalone.tmpHome))
      .toMatchObject({ volume: ended });
    await page.waitForTimeout(HELD_REST_MS);
    expect(await playedPreviews(page)).toBe(1);
  });

  test('Help lists the two replays, the Intro first; About holds the version, the links and the contributors @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const help = await openSettings(page, 'help');
    const rowNames = await help
      .locator('[data-testid="settings-row"]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-name')));
    expect(rowNames).toEqual(['Replay the Intro', 'Replay the Tutorial', 'Debug View']);
    await expect(
      settingsRow(help, 'Replay the Intro').getByRole('button', { name: 'Replay the Intro' }),
    ).toHaveText('Replay');
    // This office declined the Pixel Office MCP: the tutorial's row says why it cannot start.
    const tutorial = settingsRow(help, 'Replay the Tutorial');
    await expect(tutorial.getByTestId('tutorial-unavailable')).not.toBeEmpty();
    await expect(tutorial.getByRole('button', { name: 'Replay the Tutorial' })).toBeDisabled();

    const about = await openSettingsCategory(settingsWindow(page), 'about');
    await expect(about.locator('[data-testid="settings-row"]')).toHaveCount(0);
    await expect(about.getByRole('heading', { name: 'Pixel Agents' })).toBeVisible();
    await expect(about.getByTestId('about-version')).toHaveAccessibleName(/^Version \d+\.\d+\.\d+/);
    await expect(about).toContainText('created by Pablo De Lucca');
    const links = about.getByRole('navigation', { name: 'Pixel Agents links' }).getByRole('link');
    await expect(links).toHaveText(['Website', 'GitHub', 'Discord']);
    await expect(links.nth(0)).toHaveAttribute('href', 'https://pixel-agents.com');
    await expect(links.nth(1)).toHaveAttribute(
      'href',
      'https://github.com/pixel-agents-hq/pixel-agents',
    );
    await expect(links.nth(2)).toHaveAttribute('href', /^https:\/\/discord\.gg\//);
    // The contributors, the two leads first, each a link to their profile; the author is not one of them.
    await expect(about.getByRole('heading', { name: 'Contributors' })).toBeVisible();
    const contributors = about.getByTestId('about-contributors').getByRole('link');
    await expect(contributors.nth(0)).toHaveText('@florintimbuc');
    await expect(contributors.nth(1)).toHaveText('@NNTin');
    await expect(contributors.nth(0)).toHaveAttribute('href', 'https://github.com/florintimbuc');
    expect(await contributors.count()).toBeGreaterThan(10);
    await expect(about.getByTestId('about-contributors')).not.toContainText('@pablodelucca');
    // Centred and whole: the wordmark's middle is the page's middle, and it fits inside the page.
    const [pageBox, logoBox] = await Promise.all([
      about.boundingBox(),
      about.getByRole('heading', { name: 'Pixel Agents' }).boundingBox(),
    ]);
    expect(logoBox!.x).toBeGreaterThan(pageBox!.x);
    expect(logoBox!.x + logoBox!.width).toBeLessThan(pageBox!.x + pageBox!.width);
    await expect(contributors.filter({ hasText: '@giawa' })).toHaveCount(1);
    expect(
      Math.abs(pageBox!.x + pageBox!.width / 2 - (logoBox!.x + logoBox!.width / 2)),
    ).toBeLessThan(8);
  });
});

test.describe('Standalone / Settings window, the Intro replayed', () => {
  // The mock CLI answers the Intro's sign-in check (signed in), whatever this machine has installed.
  test.use({ standaloneOptions: { mockClaude: true } });

  test('a replayed Intro closes at any step, on its x and on Escape, and changes nothing @area:standalone', async ({
    page,
    standalone,
  }) => {
    const before = fs.readFileSync(
      path.join(standalone.tmpHome, '.pixel-agents', 'config.json'),
      'utf8',
    );
    const replay = async () => {
      const help = await openSettings(page, 'help');
      await settingsRow(help, 'Replay the Intro')
        .getByRole('button', { name: 'Replay the Intro' })
        .click();
      await expect(settingsWindow(page)).toBeHidden();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible({ timeout: 30_000 });
      return dialog;
    };

    // On its first message: the x at the box's right end, level with the greeter's name.
    let dialog = await replay();
    await expect(dialog).toContainText('Welcome to Pixel Agents!');
    await page.screenshot({ path: test.info().outputPath('replay-first.png') });
    await dialog.getByRole('button', { name: 'Close the Intro' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();

    // Further in, at the choices: Escape.
    dialog = await replay();
    await advanceIntroToChoices(dialog);
    const close = dialog.getByRole('button', { name: 'Close the Intro' });
    await expect(close).toBeVisible();
    // The x (at the box's right end) stands clear of the step's menu: a press on either is never the other's.
    const [closeBox, menuBox] = await Promise.all([
      close.boundingBox(),
      dialog.getByTestId('intro-menu').boundingBox(),
    ]);
    const apart =
      closeBox!.x + closeBox!.width <= menuBox!.x ||
      menuBox!.x + menuBox!.width <= closeBox!.x ||
      closeBox!.y + closeBox!.height <= menuBox!.y ||
      menuBox!.y + menuBox!.height <= closeBox!.y;
    expect(apart).toBe(true);
    await page.screenshot({ path: test.info().outputPath('replay-choices.png') });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Nothing was answered, so nothing changed.
    expect(
      fs.readFileSync(path.join(standalone.tmpHome, '.pixel-agents', 'config.json'), 'utf8'),
    ).toBe(before);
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
