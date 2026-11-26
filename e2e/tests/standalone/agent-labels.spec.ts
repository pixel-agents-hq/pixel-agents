import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import { sendHookEvent, sessionStartStartup } from '../../helpers/hooks';
import {
  expectOverlayCount,
  expectOverlayVisible,
  getAgentOverlays,
  getOverlayByText,
  selectCharacter,
} from '../../helpers/office';
import { setSettings } from '../../helpers/webview';

/** The agents' characters in the office (the greeter aside). */
function agentCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const hooks = (
      window as unknown as {
        __pixelAgentsTestHooks?: { getCharacters?: () => Array<{ isGreeter?: boolean }> };
      }
    ).__pixelAgentsTestHooks;
    return hooks?.getCharacters?.().filter((ch) => !ch.isGreeter).length ?? 0;
  });
}

/** Long enough for an overlay that should NOT appear to have had its chance:
 *  the label is redrawn every frame. */
const SETTLE_MS = 500;

/** The default cast's names (core/src/defaultCharacterProfiles.ts): the name
 *  part of an agent with no Nickname is one of them. */
const DEFAULT_CAST_NAME = /^(Byte|Nova|Pip|Echo|Dot|Volt)$/;

test.describe('Standalone / agent labels at rest', () => {
  test('a resting label shows only in the statuses switched on @area:standalone', async ({
    page,
    standalone,
  }) => {
    // Only a Permission request keeps the label up at rest.
    await setSettings(page, { labelsAtRest: ['Permission Request'], watchAllSessions: true });

    const sessionId = 'standalone-agent-labels';
    const hooks = standalone.hookServerConfig;
    await sendHookEvent(hooks, sessionStartStartup(sessionId, standalone.workspaceDir));
    await sendHookEvent(hooks, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: path.join(standalone.workspaceDir, 'notes.ts') },
    });

    // Active: the character is in the office, with no label over it.
    await expect.poll(() => agentCount(page), { timeout: 10_000 }).toBe(1);
    await page.waitForTimeout(SETTLE_MS);
    await expectOverlayCount(page, 0);

    // A Permission request: the resting label appears, faint.
    await sendHookEvent(hooks, { session_id: sessionId, hook_event_name: 'PermissionRequest' });
    await expectOverlayVisible(page, 'Needs approval');
    await expect(getOverlayByText(page, 'Needs approval').locator(':scope > div')).toHaveCSS(
      'opacity',
      '0.75',
    );

    // Done: gone again.
    await sendHookEvent(hooks, { session_id: sessionId, hook_event_name: 'PostToolUse' });
    await sendHookEvent(hooks, { session_id: sessionId, hook_event_name: 'Stop' });
    await expectOverlayCount(page, 0);

    // Switching Done on brings it back at once, in this office.
    await setSettings(page, { labelsAtRest: ['Permission Request', 'Done'] });
    await expectOverlayVisible(page, 'Idle');
    await expect(getAgentOverlays(page)).toHaveCount(1);
  });

  test('a change in one office reaches another office open on the same server @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, { labelsAtRest: false, watchAllSessions: true });
    const sessionId = 'standalone-agent-labels-two-offices';
    await sendHookEvent(
      standalone.hookServerConfig,
      sessionStartStartup(sessionId, standalone.workspaceDir),
    );
    await sendHookEvent(standalone.hookServerConfig, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: path.join(standalone.workspaceDir, 'two.ts') },
    });
    await expect.poll(() => agentCount(page), { timeout: 10_000 }).toBe(1);

    // A second office on the same server, open before the change.
    const other = await page.context().newPage();
    try {
      // The harness flag the fixture gives its own page: the test hooks read below.
      await other.addInitScript(() => {
        (window as unknown as { __PIXEL_AGENTS_E2E?: boolean }).__PIXEL_AGENTS_E2E = true;
      });
      await other.goto(page.url());
      await expect.poll(() => agentCount(other), { timeout: 30_000 }).toBe(1);
      await other.waitForTimeout(SETTLE_MS);
      await expectOverlayCount(other, 0);

      // Active switched on in the first office: the second draws the label.
      await setSettings(page, { labelsAtRest: ['Active'] });
      await expectOverlayCount(other, 1);
      await expect(getAgentOverlays(other).first()).toBeVisible();
    } finally {
      await other.close();
    }
  });

  test('each form carries the parts chosen for it, at the chosen size and opacity @area:standalone', async ({
    page,
    standalone,
  }) => {
    await setSettings(page, {
      watchAllSessions: true,
      labelsAtRest: ['Active'],
      labelParts: { resting: ['Activity'], hovered: ['Activity', 'Name'] },
      labelSize: 'Large',
      restingOpacity: '50%',
    });

    const sessionId = 'standalone-agent-label-parts';
    const hooks = standalone.hookServerConfig;
    await sendHookEvent(hooks, sessionStartStartup(sessionId, standalone.workspaceDir));
    await sendHookEvent(hooks, {
      session_id: sessionId,
      hook_event_name: 'PreToolUse',
      tool_name: 'Read',
      tool_input: { file_path: path.join(standalone.workspaceDir, 'parts.ts') },
    });

    // At rest: the activity alone, large, at half opacity.
    const label = getOverlayByText(page, 'parts.ts');
    await expect(label).toBeVisible({ timeout: 10_000 });
    const box = label.locator(':scope > div');
    await expect(box).toHaveCSS('opacity', '0.5');
    await expect(box.getByText(/parts\.ts/)).toHaveCSS('font-size', '26px');
    await expect(label.getByTestId('agent-overlay-origin')).toHaveCount(0);
    await expect(label.getByTestId('context-gauge')).toHaveCount(0);

    // Looked at (selected, as hovered): the hovered form, opaque, with the
    // agent's name — its character's, since it has no Nickname — on the
    // origin line, and still no Directory.
    await selectCharacter(page, Number(await label.getAttribute('data-agent-id')));
    await expect(box).toHaveCSS('opacity', '1');
    await expect(label.getByTestId('agent-overlay-origin')).toHaveText(DEFAULT_CAST_NAME);
  });
});
