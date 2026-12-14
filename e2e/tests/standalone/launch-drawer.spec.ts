import fs from 'node:fs';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import { preToolUseBash } from '../../helpers/hooks';
import {
  arrangeNextClaudeInvocation,
  claudeScenario,
  waitForClaudeHookSetup,
} from '../../helpers/mock-claude';
import { expectOverlayCount, expectOverlayVisibleWithTexts } from '../../helpers/office';
import { appendJsonlRecord, createClaudeTranscript } from '../../helpers/team';
import { heldTouch } from '../../helpers/touch';
import {
  addDirectory,
  closeSettings,
  directoryPencil,
  getDirectoryModal,
  getDirectorySuggestions,
  getLaunchDrawer,
  getSettingChecked,
  getSettingChoice,
  openDirectoryModal,
  openLaunchDrawer,
  openSettingsRow,
  PERMISSION_MODE_LABEL,
  setSettings,
  SHOW_START_DIRECTORY_LABEL,
  submitDirectoryModal,
} from '../../helpers/webview';

/**
 * The standalone launch surface: the host contributes the directory the server
 * was started from as a Directory whose name and path are its own (only its
 * default characters can be set), a plain press of the launch button opens the
 * drawer (it never launches by itself), and clicking a row launches an agent
 * into that Directory.
 *
 * Terminal-driven, so it follows the scenario-builder rule (e2e/README.md
 * "Mocking model & rules"): the mock performs all timed actions; the test only
 * hovers, clicks and observes.
 */
test.describe('Standalone / launch drawer', () => {
  // Same POSIX-only constraint as the terminal spec: the PTY spawns the mock's
  // bash wrapper directly, and the .cmd shim needs a cmd.exe hop.
  test.skip(process.platform === 'win32', 'PTY spawn of the .cmd mock shim is untested on Windows');
  test.use({ standaloneOptions: { mockClaude: true } });

  test('the server start directory is a badged host row that launches an agent labeled with it @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, { labelsAtRest: true });
    await waitForClaudeHookSetup(standalone.tmpHome);

    // Once launched the mock reports a Bash tool at t+1s and holds open, so the
    // character has a stable activity label to assert alongside its origin.
    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('standalone drawer launch')
        .at(1_000)
        .emitHook(preToolUseBash('{{sessionId}}', 'npm test') as Record<string, unknown>)
        .holdOpenFor(60_000)
        .build(),
    );

    // A plain press opens the drawer instead of launching: the first click's
    // only effect is the list.
    await page.getByRole('button', { name: 'New agent' }).click();
    const drawer = getLaunchDrawer(page);
    await expect(drawer).toBeVisible();

    // The host contributes exactly one Directory: its start cwd, named after
    // the directory itself.
    const directoryName = path.basename(standalone.workspaceDir);
    const row = drawer.getByRole('button', { name: directoryName, exact: true });
    await expect(row).toBeVisible();
    await expect(row.getByText('host', { exact: true })).toBeVisible();
    // The row is the only control inside it, with no nested edit affordance
    // (a row's buttons hang beside the drawer).
    await expect(row.locator('button')).toHaveCount(0);

    await row.click();

    // The launch really happened in that Directory: its name is the character's
    // origin label, under the activity the mock produced. Exactly one agent —
    // the press that opened the drawer launched nothing.
    await expectOverlayCount(page, 1);
    await expectOverlayVisibleWithTexts(page, ['Running: npm test', directoryName]);
  });
});

test.describe('Standalone / host Directory characters', () => {
  test("the start directory's pencil sets its default characters and nothing else @area:standalone", async ({
    page,
    standalone,
  }) => {
    const directoryName = path.basename(standalone.workspaceDir);
    let drawer = await openLaunchDrawer(page);
    await (await directoryPencil(page, drawer, directoryName)).click();

    // The modal shows the row as the host defines it: no name or path to
    // type, no Worktree settings, nothing to delete. Only the characters.
    const modal = getDirectoryModal(page);
    await expect(modal.locator('[data-testid="directory-host-row"]')).toContainText(directoryName);
    await expect(modal.getByPlaceholder('Project name')).toHaveCount(0);
    await expect(modal.getByPlaceholder('~/code/my-project')).toHaveCount(0);
    await expect(modal.locator('[data-testid="directory-worktrees"]')).toHaveCount(0);
    await expect(modal.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);

    await modal.getByRole('button', { name: 'Add a default character' }).click();
    await modal.locator('[data-testid="directory-character-options"] button').first().click();
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(modal).toHaveCount(0);

    // Still the host's row, badge and all, now with the character to launch as.
    drawer = await openLaunchDrawer(page);
    const row = drawer.locator('[data-testid="directory-row"]', { hasText: directoryName });
    await expect(row.getByText('host', { exact: true })).toBeVisible();
    await expect(row.locator('[data-testid="directory-characters"] button')).toHaveCount(1);

    // Stored beside the user's Directories, never as one of them.
    const configPath = path.join(standalone.tmpHome, '.pixel-agents', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      directories?: unknown[];
      hostDirectoryDefaults?: Array<{ characters: number[] }>;
    };
    expect(config.directories ?? []).toEqual([]);
    expect(config.hostDirectoryDefaults?.map((d) => d.characters.length)).toEqual([1]);
  });
});

/**
 * Directories the user defines in the office: added in the modal, persisted
 * machine-wide in the shared config, and launchable from the drawer.
 */
test.describe('Standalone / user-defined Directories', () => {
  test.skip(process.platform === 'win32', 'PTY spawn of the .cmd mock shim is untested on Windows');
  test.use({ standaloneOptions: { mockClaude: true } });

  test('a Directory added in the modal launches an agent and is still there after a reload @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, { labelsAtRest: true });
    await waitForClaudeHookSetup(standalone.tmpHome);

    // A real directory outside the host's own: proving the launch went here
    // rather than into the server's cwd is the whole point.
    const target = path.join(standalone.workspaceDir, 'side-project');
    fs.mkdirSync(target, { recursive: true });

    await addDirectory(page, { name: 'Side Project', path: target });

    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('user directory launch')
        .at(1_000)
        .emitHook(preToolUseBash('{{sessionId}}', 'npm test') as Record<string, unknown>)
        .holdOpenFor(60_000)
        .build(),
    );

    const drawer = await openLaunchDrawer(page);
    const row = drawer.getByRole('button', { name: 'Side Project', exact: true });
    // User-defined: no host badge, and a pencil to re-open the modal on it.
    await expect(row.getByText('host', { exact: true })).toHaveCount(0);
    await expect(await directoryPencil(page, drawer, 'Side Project')).toBeVisible();

    await row.click();

    // The agent really runs in that Directory: the character's origin label is
    // the NAME the Directory was given — "Side Project", not the path's
    // "side-project" — which is also the identity its Area mapping is keyed by.
    await expectOverlayCount(page, 1);
    await expectOverlayVisibleWithTexts(page, ['Running: npm test', 'Side Project']);

    // Machine-wide persistence, not page state: it comes back from the shared
    // config in the isolated HOME.
    const configPath = path.join(standalone.tmpHome, '.pixel-agents', 'config.json');
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      directories?: Array<{ name: string; path: string }>;
    };
    expect(cfg.directories).toEqual([{ name: 'Side Project', path: target }]);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    // Park the pointer away from the launch button first: the drawer opens on
    // hover, and a mouse already sitting on the remounted button might not
    // produce the enter event the drawer waits for.
    await page.mouse.move(0, 0);
    const reloaded = await openLaunchDrawer(page);
    await expect(reloaded.getByRole('button', { name: 'Side Project', exact: true })).toBeVisible();
  });

  test('deleting a Directory drops its row and leaves its running agent alone @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, { labelsAtRest: true });
    await waitForClaudeHookSetup(standalone.tmpHome);

    const target = path.join(standalone.workspaceDir, 'doomed-project');
    fs.mkdirSync(target, { recursive: true });
    await addDirectory(page, { name: 'Doomed Project', path: target });

    await arrangeNextClaudeInvocation(
      standalone.tmpHome,
      claudeScenario('deleted directory launch')
        .at(1_000)
        .emitHook(preToolUseBash('{{sessionId}}', 'npm test') as Record<string, unknown>)
        .holdOpenFor(60_000)
        .build(),
    );

    await (
      await openLaunchDrawer(page)
    )
      .getByRole('button', { name: 'Doomed Project', exact: true })
      .click();
    await expectOverlayVisibleWithTexts(page, ['Running: npm test', 'Doomed Project']);

    // Delete through the pencil's modal.
    await (await directoryPencil(page, await openLaunchDrawer(page), 'Doomed Project')).click();
    const modal = getDirectoryModal(page);
    await modal.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(modal).toBeHidden();

    const drawer = await openLaunchDrawer(page);
    await expect(drawer.getByRole('button', { name: 'Doomed Project', exact: true })).toHaveCount(
      0,
    );

    // Cleanup is never destructive: the agent launched from it is still working,
    // still wearing the name the Directory had when it started.
    await expectOverlayCount(page, 1);
    await expectOverlayVisibleWithTexts(page, ['Running: npm test', 'Doomed Project']);
  });
});

/** No terminal involved: validation happens before anything is launched, so
 *  this runs on every platform (unlike the PTY-driven cases above). */
test.describe('Standalone / Directory validation', () => {
  test('an invalid path is refused inline and nothing is persisted @area:standalone', async ({
    page,
    standalone,
  }) => {
    const missing = path.join(standalone.workspaceDir, 'does-not-exist');
    const modal = await openDirectoryModal(page);

    await submitDirectoryModal(modal, { name: 'Ghost', path: missing });

    // The modal stays open with the host's reason on it.
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('alert')).toContainText(missing);

    const configPath = path.join(standalone.tmpHome, '.pixel-agents', 'config.json');
    const cfg = fs.existsSync(configPath)
      ? (JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
          directories?: Array<{ name: string }>;
        })
      : {};
    expect(cfg.directories ?? []).toEqual([]);

    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    const drawer = await openLaunchDrawer(page);
    await expect(drawer.getByRole('button', { name: 'Ghost', exact: true })).toHaveCount(0);
  });
});

/**
 * The modal's tappable path suggestions: directories the coding agent has
 * already been run in, recovered from the session transcripts under the
 * isolated HOME.
 *
 * No terminal is involved — this is the host reading history off disk — so the
 * sessions are seeded as plain transcripts rather than driven through a mock
 * claude scenario (e2e/README.md's scenario rule governs tests that simulate a
 * RUNNING agent; these are finished sessions that predate the office). Nothing
 * mutates a live transcript.
 */
test.describe('Standalone / Directory suggestions', () => {
  /** A finished session that recorded `cwd`, the way a past agent run leaves it. */
  function seedPastSession(tmpHome: string, cwd: string, sessionId: string): void {
    const { transcriptPath } = createClaudeTranscript(tmpHome, cwd, sessionId);
    appendJsonlRecord(transcriptPath, {
      type: 'user',
      cwd,
      message: { role: 'user', content: 'ship it' },
    });
  }

  test('a past session offers its working directory as a tap that fills the path @area:standalone', async ({
    page,
    standalone,
  }) => {
    const worked = path.join(standalone.workspaceDir, 'worked-here');
    fs.mkdirSync(worked, { recursive: true });
    // Deleted since that session ran: a suggestion for it could only ever be
    // refused, so it must not be offered.
    const vanished = path.join(standalone.workspaceDir, 'vanished');

    seedPastSession(standalone.tmpHome, worked, 'worked-session');
    seedPastSession(standalone.tmpHome, vanished, 'vanished-session');
    // The server's own start directory is already a Directory in the drawer, so
    // it must not be offered. Recorded resolved, the way a process reports its
    // own cwd — on macOS the temp dir reaches us through the /var → /private/var
    // symlink, and the host contributes the resolved side of it.
    seedPastSession(standalone.tmpHome, fs.realpathSync(standalone.workspaceDir), 'host-session');

    const modal = await openDirectoryModal(page);
    const suggestions = getDirectorySuggestions(modal);
    const workedSuggestion = suggestions.getByRole('button', { name: worked, exact: true });
    await expect(workedSuggestion).toBeVisible({ timeout: 15_000 });
    await expect(suggestions.getByRole('button', { name: vanished, exact: true })).toHaveCount(0);
    await expect(
      suggestions.getByRole('button', {
        name: fs.realpathSync(standalone.workspaceDir),
        exact: true,
      }),
    ).toHaveCount(0);

    // A tap fills the field and nothing else — the entry still needs a name and
    // a Save, which is what makes suggestions safe to offer on a phone.
    await workedSuggestion.click();
    await expect(modal.getByPlaceholder('~/code/my-project')).toHaveValue(worked);
    await expect(modal).toBeVisible();

    // And the filled path is a usable one: saving it produces the drawer row.
    await submitDirectoryModal(modal, { name: 'Worked Here', path: worked });
    await expect(modal).toBeHidden({ timeout: 15_000 });
    const drawer = await openLaunchDrawer(page);
    await expect(drawer.getByRole('button', { name: 'Worked Here', exact: true })).toBeVisible();

    // Now that it IS a Directory, it stops being a suggestion.
    await drawer.getByRole('button', { name: '+ Directory', exact: true }).click();
    const reopened = getDirectoryModal(page);
    await expect(reopened).toBeVisible();
    await expect(
      getDirectorySuggestions(reopened).getByRole('button', { name: worked, exact: true }),
    ).toHaveCount(0, { timeout: 15_000 });
  });
});

test.describe('Standalone / host Directory setting', () => {
  // The product default, which every other spec's seed overrides.
  test.use({ standaloneOptions: { seedConfig: { standalone: { showHostDirectories: false } } } });

  test('the start directory is hidden by default and Show Start Directory lists it @area:standalone', async ({
    page,
    standalone,
  }) => {
    const directoryName = path.basename(standalone.workspaceDir);

    // Off by default: the drawer has only the + Directory row.
    expect(await getSettingChecked(page, 'general', SHOW_START_DIRECTORY_LABEL)).toBe(false);
    let drawer = await openLaunchDrawer(page);
    await expect(drawer.getByRole('button', { name: '+ Directory', exact: true })).toBeVisible();
    await expect(drawer.getByRole('button', { name: directoryName, exact: true })).toHaveCount(0);
    // The drawer is a hover surface: parking the pointer away closes it.
    await page.mouse.move(0, 0);
    await expect(drawer).toBeHidden();

    // On: the start directory is a badged host row.
    await setSettings(page, { showStartDirectory: true });
    drawer = await openLaunchDrawer(page);
    const row = drawer.getByRole('button', { name: directoryName, exact: true });
    await expect(row).toBeVisible();
    await expect(row.getByText('host', { exact: true })).toBeVisible();

    // The choice is the host's, persisted: a reload keeps the row.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await page.mouse.move(0, 0);
    drawer = await openLaunchDrawer(page);
    await expect(drawer.getByRole('button', { name: directoryName, exact: true })).toBeVisible();
  });
});

test.describe('Standalone / permission mode', () => {
  test('the permission mode lands on disk and survives a reload @area:standalone', async ({
    page,
    standalone,
  }) => {
    // Auto by default, the three modes offered, and nothing in the launch flow
    // offers a mode any more — the hover gesture belongs to the Directory drawer.
    expect(await getSettingChoice(page, 'agents', PERMISSION_MODE_LABEL)).toBe('Auto');
    await expect(page.getByText('Skip permissions mode')).toHaveCount(0);
    const row = await openSettingsRow(page, 'agents', PERMISSION_MODE_LABEL);
    await expect(row.getByRole('radio')).toHaveText(['Ask', 'Auto', 'Skip']);
    await closeSettings(page);

    await setSettings(page, { permissionMode: 'skip' });

    // It is the host's persisted mode, in its own namespace.
    const configPath = path.join(standalone.tmpHome, '.pixel-agents', 'config.json');
    await expect
      .poll(
        () => {
          try {
            const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
              standalone?: { permissionMode?: string };
            };
            return cfg.standalone?.permissionMode ?? null;
          } catch {
            return null;
          }
        },
        { timeout: 10_000 },
      )
      .toBe('skip');

    // Reload: the choice comes back from that persisted config, not from
    // anything the page kept in memory.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    expect(await getSettingChoice(page, 'agents', PERMISSION_MODE_LABEL)).toBe('Skip');
  });

  test('choosing a permission mode in one office shows it in another already open @area:standalone', async ({
    page,
    standalone: _standalone,
  }) => {
    // A second tokened office, open BEFORE the change: it loaded "Auto" (the
    // default) and must not keep showing that while every launch now runs in ask.
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(other.getByRole('button', { name: 'Settings', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    expect(await getSettingChoice(other, 'agents', PERMISSION_MODE_LABEL)).toBe('Auto');

    await setSettings(page, { permissionMode: 'ask' });

    // No reload: the change has to reach the open office by itself.
    await expect
      .poll(() => getSettingChoice(other, 'agents', PERMISSION_MODE_LABEL), { timeout: 10_000 })
      .toBe('Ask');
    await other.close();
  });
});

/**
 * A long Directory list must not push the drawer off the screen: the drawer is
 * rendered above the launch button and the app hides overflow, so anything
 * above the viewport's top edge is unreachable. Seeded straight into the
 * shared config (the list's source of truth); none of these is ever launched,
 * so the paths need not exist.
 */
const MANY_DIRECTORIES = Array.from({ length: 33 }, (_, i) => ({
  name: `Project ${String(i + 1).padStart(2, '0')}`,
  path: `/pixel-agents-e2e/project-${String(i + 1)}`,
}));

/** The drawer sits wholly inside the viewport, `+ Directory` included, and the
 *  last row can be scrolled to. */
async function expectDrawerFits(page: Page, drawer: Locator): Promise<void> {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('no viewport');
  const box = await drawer.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);

  const add = drawer.getByRole('button', { name: '+ Directory', exact: true });
  await expect(add).toBeInViewport({ ratio: 1 });
  const last = drawer.getByRole('button', { name: 'Project 33', exact: true });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  // Scrolling the rows never scrolls the pinned `+ Directory` away.
  await expect(add).toBeInViewport({ ratio: 1 });
}

test.describe('Standalone / long Directory lists', () => {
  test.use({ standaloneOptions: { seedConfig: { directories: MANY_DIRECTORIES } } });

  test('the drawer fits the viewport, its rows scroll, and + Directory stays reachable @area:standalone', async ({
    page,
    standalone: _standalone,
  }) => {
    // The default desktop viewport, then a short one (a VS Code panel docked
    // low is about this tall).
    for (const size of [
      { width: 1280, height: 800 },
      { width: 1280, height: 360 },
    ]) {
      await page.setViewportSize(size);
      await page.mouse.move(size.width - 1, 0);
      const drawer = await openLaunchDrawer(page);
      await expectDrawerFits(page, drawer);
      await drawer.getByRole('button', { name: '+ Directory', exact: true }).click();
      await expect(getDirectoryModal(page)).toBeVisible();
      await getDirectoryModal(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    }
  });
});

test.describe('Standalone / long Directory lists on a phone', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    standaloneOptions: {
      viewport: { width: 390, height: 844 },
      seedConfig: { directories: MANY_DIRECTORIES },
    },
  });

  test('the phone drawer fits above the card bar and keeps + Directory reachable @area:mobile', async ({
    page,
    standalone: _standalone,
  }) => {
    await page.getByTitle('Launch agent', { exact: true }).tap();
    const drawer = getLaunchDrawer(page);
    await expect(drawer).toBeVisible();
    await expectDrawerFits(page, drawer);
    await drawer.getByRole('button', { name: '+ Directory', exact: true }).tap();
    await expect(getDirectoryModal(page)).toBeVisible();
  });
});

test.describe('Standalone / Directory row buttons on a phone', () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    standaloneOptions: {
      mockClaude: true,
      viewport: { width: 390, height: 844 },
      seedConfig: { directories: MANY_DIRECTORIES.slice(0, 3) },
    },
  });

  test('a long press on a row reveals its buttons instead of launching; a tap elsewhere hides them; the pencil edits @area:mobile', async ({
    page,
    standalone: _standalone,
  }) => {
    await page.getByTitle('Launch agent', { exact: true }).tap();
    const drawer = getLaunchDrawer(page);
    await expect(drawer).toBeVisible();
    const row = drawer.getByRole('button', { name: 'Project 01', exact: true });
    const pencil = page.getByRole('button', { name: 'Edit Project 01' });
    // No hover on a phone: nothing beside the drawer until a long press.
    await expect(pencil).toBeHidden();

    await heldTouch(page, row, 900);
    await expect(pencil).toBeVisible();
    // Revealing is all it did: the drawer is still open and no agent launched.
    await expect(drawer).toBeVisible();
    await expect(page.getByTitle('Agent 1', { exact: true })).toHaveCount(0);

    // A tap elsewhere (the office, above the drawer) hides them, closing
    // the drawer with them; reopened, it shows no stack until the next press.
    await page.touchscreen.tap(195, 120);
    await expect(pencil).toBeHidden();
    await expect(drawer).toBeHidden();
    await page.getByTitle('Launch agent', { exact: true }).tap();
    await expect(drawer).toBeVisible();
    await expect(pencil).toBeHidden();

    // Revealed again, the pencil opens the Directory editor on that row.
    await heldTouch(page, row, 900);
    await expect(pencil).toBeVisible();
    await pencil.tap();
    const modal = getDirectoryModal(page);
    await expect(modal).toBeVisible();
    await expect(modal.getByPlaceholder('~/code/my-project')).toHaveValue(MANY_DIRECTORIES[0].path);
  });
});
