import fs from 'node:fs';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import type { TestHooksWindow } from '../../helpers/editor';
import {
  ourHookEvents,
  sendHookEvent,
  sessionEndClear,
  sessionEndExit,
  sessionStartClear,
  sessionStartStartup,
} from '../../helpers/hooks';
import {
  advanceIntroToChoices,
  backInIntro,
  chooseInIntro,
  finishIntro,
  introChoice,
  readIntro,
} from '../../helpers/intro';
import { expectContextGauge, expectOverlayCount, expectOverlayVisible } from '../../helpers/office';
import type { RecordedServerMessage } from '../../helpers/standalone';
import { getClaudeProjectDir } from '../../helpers/team';
import {
  isSwitchOn,
  openSettings,
  setSettings,
  settingsReadMore,
  settingsRow,
  settingsSwitch,
  settingsTerms,
} from '../../helpers/webview';

test.describe('Standalone / hooks', () => {
  test('propagates hook-driven lifecycle into the browser UI @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, {
      labelsAtRest: true,
      watchAllSessions: true,
    });
    await standalone.drainMessages();

    const sessionId = 'standalone-hooks-test-session';
    const filePath = path.join(standalone.workspaceDir, 'demo.ts');

    await sendHookEvent(
      standalone.hookServerConfig,
      sessionStartStartup(sessionId, standalone.workspaceDir),
    );
    // Settle wait before the negative assertion: SessionStart only stages a
    // pending session, so no overlay should appear. Without the wait,
    // toHaveCount(0) passes instantly just because the overlay has not been
    // created yet, which would not actually prove SessionStart stays invisible.
    // See e2e/helpers/office.ts wait-strategy conventions (negative assertion).
    await page.waitForTimeout(500);
    await expectOverlayCount(page, 0);

    await sendHookEvent(standalone.hookServerConfig, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: filePath },
    });

    await expectOverlayCount(page, 1);
    await expectOverlayVisible(page, 'Reading demo.ts');
    const preToolMessages = await standalone.drainMessages();
    const toolStart = preToolMessages.find(
      (message): message is RecordedServerMessage & { type: 'agentToolStart' } =>
        message.type === 'agentToolStart',
    );
    expect(preToolMessages.some((message) => message.type === 'agentCreated')).toBe(true);
    expect(toolStart).toBeTruthy();
    expect(
      preToolMessages.some(
        (message) => message.type === 'agentStatus' && message.status === 'active',
      ),
    ).toBe(true);

    await sendHookEvent(standalone.hookServerConfig, {
      session_id: sessionId,
      hook_event_name: 'PermissionRequest',
    });
    await expectOverlayVisible(page, 'Needs approval');
    const permissionMessages = await standalone.drainMessages();
    expect(permissionMessages.some((message) => message.type === 'agentToolPermission')).toBe(true);

    await sendHookEvent(standalone.hookServerConfig, {
      session_id: sessionId,
      hook_event_name: 'PostToolUse',
    });
    const postToolMessages = await standalone.drainMessages();
    expect(
      postToolMessages.some(
        (message) =>
          message.type === 'agentToolDone' &&
          message.toolId === toolStart?.toolId &&
          message.id === toolStart?.id,
      ),
    ).toBe(true);
    await expectOverlayVisible(page, 'Needs approval');

    await sendHookEvent(standalone.hookServerConfig, {
      session_id: sessionId,
      hook_event_name: 'Notification',
      notification_type: 'idle_prompt',
    });
    await expectOverlayVisible(page, 'Waiting for input');
    const notificationMessages = await standalone.drainMessages();
    expect(notificationMessages.some((message) => message.type === 'agentToolsClear')).toBe(true);
    expect(
      notificationMessages.some(
        (message) => message.type === 'agentStatus' && message.status === 'waiting',
      ),
    ).toBe(true);

    await sendHookEvent(standalone.hookServerConfig, sessionEndExit(sessionId));
    await expectOverlayCount(page, 0);
    const sessionEndMessages = await standalone.drainMessages();
    expect(sessionEndMessages.some((message) => message.type === 'agentClosed')).toBe(true);
  });
});

test.describe('Standalone / context after /clear', () => {
  // /clear empties the context: a real 0, so the gauge over the character and
  // the bar along the agent's card both drop to FULL rather than vanishing.
  test('a cleared session shows a full gauge on the character and the card @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, { labelsAtRest: true, watchAllSessions: true });
    const projectDir = getClaudeProjectDir(standalone.tmpHome, standalone.workspaceDir);
    fs.mkdirSync(projectDir, { recursive: true });

    // A session halfway through a 200k window.
    const before = 'standalone-clear-before';
    const beforeTranscript = path.join(projectDir, `${before}.jsonl`);
    const turn = {
      type: 'assistant',
      message: { role: 'assistant', content: [], usage: { cache_read_input_tokens: 100_000 } },
    };
    fs.writeFileSync(beforeTranscript, `${JSON.stringify(turn)}\n`);
    await sendHookEvent(
      standalone.hookServerConfig,
      sessionStartStartup(before, standalone.workspaceDir, beforeTranscript),
    );
    await sendHookEvent(standalone.hookServerConfig, {
      session_id: before,
      hook_event_name: 'Stop',
    });
    await expectContextGauge(page, 50);
    const cardBar = page.getByTestId('card-context-bar');
    await expect(cardBar).toHaveAttribute('title', '50% context left');

    // /clear: SessionEnd(clear), then SessionStart(clear) on a fresh transcript.
    const after = 'standalone-clear-after';
    const afterTranscript = path.join(projectDir, `${after}.jsonl`);
    const clearRecord = {
      type: 'user',
      message: { role: 'user', content: '<command-name>/clear</command-name>' },
    };
    fs.writeFileSync(afterTranscript, `${JSON.stringify(clearRecord)}\n`);
    await sendHookEvent(standalone.hookServerConfig, sessionEndClear(before));
    await sendHookEvent(
      standalone.hookServerConfig,
      sessionStartClear(after, standalone.workspaceDir, afterTranscript),
    );

    await expectContextGauge(page, 0);
    await expect(cardBar).toHaveAttribute('title', '100% context left');
  });
});

/**
 * The standalone consent path end to end. The fixture normally seeds a granted Claude consent; these opt out, so the
 * CLI starts with nothing installed and the server asks over the tokened /ws handshake — the SAME in-app dialog the
 * VS Code webview shows (pinned in claude/hooks-on/consent.spec.ts). Here the pins are the standalone-only halves:
 * the token boundary and the checkbox route.
 */
test.describe('Standalone / hooks consent', () => {
  // The mock CLI answers the Intro's sign-in check (signed in), whatever this machine has installed.
  test.use({ seedHooksConsent: false, standaloneOptions: { mockClaude: true } });

  function readConsentFrom(tmpHome: string): boolean {
    try {
      const raw = fs.readFileSync(path.join(tmpHome, '.pixel-agents', 'config.json'), 'utf8');
      const consent = (JSON.parse(raw) as { hooksConsent?: Record<string, string> }).hooksConsent;
      return consent?.claude === 'granted';
    } catch {
      return false;
    }
  }

  function ourHookEventCount(tmpHome: string): number {
    return ourHookEvents(tmpHome).length;
  }

  // The operator's route: the printed tokened URL loads a privileged session,
  // the Intro rides the handshake, and ticking Live updates writes the hooks.
  test('the tokened page shows the Intro and Live updates writes the hooks @area:standalone', async ({
    page,
    standalone,
  }) => {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    // The first run's greeter is always Byte, and its tour has no close of its own.
    await expect(dialog.getByTestId('intro-dialog-name')).toHaveText('Byte');
    await expect(dialog.getByRole('button', { name: 'Close the Intro' })).toHaveCount(0);
    await advanceIntroToChoices(dialog);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Pick what to turn on')).toBeVisible();
    // The terms travel with the request, behind Read more — the browser renders the
    // server's exact terms.
    await dialog
      .getByTestId('intro-choice-hooks')
      .getByRole('button', { name: 'Read more' })
      .click();
    // In a modal of their own, over the Intro; Escape closes it.
    const terms = page.getByTestId('intro-choice-terms');
    await expect(terms).toContainText('~/.claude/settings.json');
    await expect(terms).toContainText('Instant Detection (Hooks)');
    await page.keyboard.press('Escape');
    await expect(terms).toHaveCount(0);

    expect(fs.existsSync(path.join(standalone.tmpHome, '.claude', 'settings.json'))).toBe(false);

    await chooseInIntro(dialog, { hooks: true });

    await expect.poll(() => readConsentFrom(standalone.tmpHome), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => ourHookEventCount(standalone.tmpHome), { timeout: 15_000 }).toBe(12);

    // The install's own hooksStatus broadcast must not yank the closing step.
    await finishIntro(dialog);
  });

  // The token boundary, at the browser level: a bare-URL session still watches
  // the office but is never asked — its answer would be ignored
  // (server/__tests__/httpServerWs.test.ts pins the wire half), so showing it
  // the dialog would be a lie.
  test('an untokened spectator page never sees the consent dialog @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const bareUrl = new URL(page.url());
    bareUrl.search = '';

    const spectator = await openSpectator(page);
    try {
      // Settle before the negative assertion: the dialog, were it coming,
      // rides the webviewReady handshake that just completed.
      await spectator.waitForTimeout(2_000);
      await expect(spectator.getByRole('dialog')).toHaveCount(0);
    } finally {
      await spectator.close();
    }
  });

  // A read-only office: every change it could send is refused server-side
  // (clientMessageHandler's refuseReadOnly), so it is shown no controls that
  // send one -- while the tokened page beside it keeps them all.
  test('an untokened spectator page shows no toolbar, only a View only label @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const spectator = await openSpectator(page);
    try {
      for (const name of ['Settings', 'Layout', 'New agent']) {
        await expect(spectator.getByRole('button', { name, exact: true })).toHaveCount(0);
      }
      await expect(spectator.getByText('View only', { exact: true })).toBeVisible();
      // Its dismissal could never be recorded, so the update notice would
      // return on every load -- a read-only office doesn't show it at all.
      await expect(spectator.getByText(/^Updated to v/)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
      await expect(page.getByText('View only', { exact: true })).toHaveCount(0);
    } finally {
      await spectator.close();
    }
  });

  /**
   * The Settings-checkbox route, for a user who left Live updates off: that
   * writes nothing to ~/.claude, the checkbox shows the ACTUAL install state (not the
   * hooksEnabled preference, which still defaults true), the provider's own
   * disclosure is behind its Read more, and the switch is the consent grant.
   */
  test('the hooks checkbox reflects install state, its disclosure is behind Read more, and the switch is the consent grant @area:standalone', async ({
    page,
    standalone,
  }) => {
    const settingsPath = path.join(standalone.tmpHome, '.claude', 'settings.json');

    // First-run Intro is up; leave everything off (past its warning) — which
    // writes nothing to ~/.claude — and finish the tour.
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await advanceIntroToChoices(dialog);
    await readIntro(dialog);
    // Live updates starts ticked; everything off: it warns first.
    await introChoice(dialog, 'hooks').click();
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(dialog.getByTestId('intro-choices-warning')).toBeVisible();
    await dialog.getByRole('button', { name: 'Continue Anyway' }).click();
    await expect(dialog).toContainText("You're all set!");
    await finishIntro(dialog);
    await page.waitForTimeout(1_000);

    // Nothing installed, no consent.
    expect(fs.existsSync(settingsPath)).toBe(false);
    expect(readConsentFrom(standalone.tmpHome)).toBe(false);

    // Everything below drives ONE open modal: the checkbox is clicked
    // UNCONDITIONALLY rather than through setSettings(), whose setSwitch only
    // clicks when the current state differs from the target — if a hooksStatus
    // ever raced ahead, that would click nothing and every assertion below
    // would pass vacuously over a state this test never caused.
    const settingsPage = await openSettings(page, 'claude-code');
    const hooksCheckbox = settingsSwitch(settingsPage, 'Instant Detection (Hooks)');
    const isChecked = (): Promise<boolean> => isSwitchOn(hooksCheckbox);

    expect(await isChecked()).toBe(false);

    // Read more shows the provider's own terms (the Intro's: the server's
    // copy, so it ends on how to remove them), to read and close: it installs
    // nothing.
    await settingsReadMore(settingsPage, 'Instant Detection (Hooks)').click();
    const terms = settingsTerms(page);
    await expect(terms).toBeVisible();
    await expect(page.getByText('Live updates', { exact: true })).toBeVisible();
    await expect(
      terms.getByText('Remove them any time in Settings → Instant Detection (Hooks).'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(terms).toBeHidden();
    await page.waitForTimeout(1_000);
    expect(await isChecked()).toBe(false);
    expect(fs.existsSync(settingsPath)).toBe(false);
    expect(readConsentFrom(standalone.tmpHome)).toBe(false);

    // The switch IS the consent grant (the documented route after a decline):
    // one click, no dialog.
    await hooksCheckbox.click();
    await expect(terms).toBeHidden();

    await expect.poll(() => readConsentFrom(standalone.tmpHome), { timeout: 15_000 }).toBe(true);
    await expect.poll(() => ourHookEventCount(standalone.tmpHome), { timeout: 15_000 }).toBe(12);
    await expect.poll(() => isChecked(), { timeout: 15_000 }).toBe(true);

    // Turning it off asks nothing either.
    await hooksCheckbox.click();
    await expect.poll(() => ourHookEventCount(standalone.tmpHome), { timeout: 15_000 }).toBe(0);
    await expect.poll(() => isChecked(), { timeout: 15_000 }).toBe(false);
  });
});

/**
 * Open the office beside `page` at its bare URL (token stripped) and wait for
 * it to load. The loaded signal is the layout arriving -- not a toolbar button,
 * which a read-only office never shows.
 */
async function openSpectator(page: Page): Promise<Page> {
  const bareUrl = new URL(page.url());
  bareUrl.search = '';
  const spectator = await page.context().newPage();
  // Same harness flag the fixture gives its own page, so the app installs the
  // test hooks the loaded check below reads.
  await spectator.addInitScript(() => {
    (window as unknown as { __PIXEL_AGENTS_E2E?: boolean }).__PIXEL_AGENTS_E2E = true;
  });
  await spectator.goto(bareUrl.toString());
  await expect
    .poll(
      () =>
        spectator.evaluate(
          () => (window as TestHooksWindow).__pixelAgentsTestHooks?.getTiles?.()?.tiles.length ?? 0,
        ),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
  return spectator;
}

/** The Pixel Office MCP answer recorded in config.json (absent = unanswered). */
function readOfficeMcpConsent(tmpHome: string): string {
  try {
    const raw = fs.readFileSync(path.join(tmpHome, '.pixel-agents', 'config.json'), 'utf8');
    return (JSON.parse(raw) as { officeMcpConsent?: string }).officeMcpConsent ?? 'unanswered';
  } catch {
    return 'unanswered';
  }
}

/**
 * The Intro's choices step also asks: may agents launched here use the Pixel
 * Agents Office MCP? Continue sends every box's answer at once, and Back
 * revises them as absolute states (docs/adr/0001).
 */
test.describe('Standalone / Pixel Office MCP consent', () => {
  // The mock CLI answers the Intro's sign-in check (signed in), whatever this machine has installed.
  test.use({ seedHooksConsent: false, standaloneOptions: { mockClaude: true } });

  test('the choices step asks both, and Back revises the answer @area:standalone', async ({
    page,
    standalone,
  }) => {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    await advanceIntroToChoices(dialog);
    await expect(introChoice(dialog, 'hooks')).toBeVisible();
    await expect(introChoice(dialog, 'mcp')).toBeVisible();

    // The MCP alone: granted, the hooks declined.
    await chooseInIntro(dialog, { mcp: true });
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('granted');

    // Back keeps the boxes: swap them. The MCP declined, the hooks installed.
    await readIntro(dialog);
    await backInIntro(dialog, introChoice(dialog, 'mcp'));
    await expect(introChoice(dialog, 'mcp')).toHaveAttribute('aria-pressed', 'true');
    await introChoice(dialog, 'mcp').click();
    await chooseInIntro(dialog, { hooks: true });
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('declined');
    // The same Continue installs the hooks.
    const settings = path.join(standalone.tmpHome, '.claude', 'settings.json');
    await expect
      .poll(
        () =>
          fs.existsSync(settings) && fs.readFileSync(settings, 'utf8').includes('claude-hook.js'),
        { timeout: 15_000 },
      )
      .toBe(true);
    await finishIntro(dialog);
  });
});

test.describe('Standalone / a returning user with the usage bars on', () => {
  // Nothing answered yet: the hooks are asked about (a signed-in mock CLI).
  test.use({ standaloneOptions: { seedHooksConsent: false, mockClaude: true } });

  test('is greeted again, not welcomed, and offered only what is not on @area:standalone', async ({
    page,
    standalone,
  }) => {
    // An earlier version left the usage bars on (the status line bridge in
    // ~/.claude/settings.json) and the hooks unanswered. The ask is decided as
    // the office opens, so the page is opened again once that is so.
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30_000 });
    const script = path.join(standalone.tmpHome, '.pixel-agents', 'hooks', 'claude-statusline.js');
    fs.mkdirSync(path.join(standalone.tmpHome, '.claude'), { recursive: true });
    fs.writeFileSync(
      path.join(standalone.tmpHome, '.claude', 'settings.json'),
      JSON.stringify({ statusLine: { type: 'command', command: `node "${script}"` } }),
    );
    await page.reload();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    expect(await readIntro(dialog)).toContain("Hi again! We've added some new features");
    await expect(dialog).not.toContainText('Welcome to Pixel Agents!');
    await expect(introChoice(dialog, 'hooks')).toBeVisible();
    await expect(introChoice(dialog, 'mcp')).toBeVisible();
    await expect(introChoice(dialog, 'usage')).toHaveCount(0);
    await finishIntro(dialog);
  });
});

test.describe('Standalone / Pixel Office MCP step alone', () => {
  // Hooks answered long ago (the Intro done), the MCP never asked.
  test.use({ standaloneOptions: { seedConfig: { officeMcpConsent: undefined } } });

  test('an office that finished the Intro earlier sees the step alone; Settings follows it @area:standalone', async ({
    page,
    standalone,
  }) => {
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    // Greeted again, not welcomed: what is new, then the boxes.
    expect(await readIntro(dialog)).toContain("Hi again! We've added some new features");
    await expect(introChoice(dialog, 'mcp')).toBeVisible();
    await expect(dialog).not.toContainText('Welcome to Pixel Agents!');
    await expect(dialog).not.toContainText('settings.json');

    await finishIntro(dialog, { mcp: true });
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('granted');

    // Settings shows the switch on, with the tool groups under it.
    const settingsPage = await openSettings(page, 'pixel-office-mcp');
    const mcpRow = settingsSwitch(settingsPage, 'Pixel Office MCP');
    await expect(mcpRow).toBeVisible();
    await expect(settingsRow(settingsPage, 'Set all')).toBeVisible();
    await expect(settingsRow(settingsPage, 'Layout')).toBeVisible();
    // Off applies at once.
    await mcpRow.click();
    await expect.poll(() => readOfficeMcpConsent(standalone.tmpHome)).toBe('declined');
    await expect(settingsRow(settingsPage, 'Set all')).toHaveCount(0);
  });
});
