import fs from 'node:fs';
import type { Page } from '@playwright/test';

import { seedImplicitTeam } from '../../../server/__tests__/fixtures/claudeImplicitTeam';
import { expect, test } from '../../fixtures/standalone';
import { sendHookEvent } from '../../helpers/hooks';
import { expectOverlayCount, getAgentOverlays, getOverlayByAgentId } from '../../helpers/office';
import { setSettings } from '../../helpers/webview';

// Synthetic registry, sidecars and transcripts live exclusively in fixture HOME.
// Direct hook delivery is the documented standalone process-boundary exception.
test.describe('Standalone / observed implicit teams', () => {
  for (const flag of [undefined, 'true']) {
    test(`three in-process specialists have four characters and survive task completion (flag=${flag ?? 'absent'}) @area:standalone`, async ({
      page,
      standalone,
    }) => {
      await setSettings(page, { alwaysShowLabels: true, watchAllSessions: true });
      const fixture = seedImplicitTeam(standalone.tmpHome, undefined, undefined, undefined, flag);
      await sendHookEvent(standalone.hookServerConfig, {
        hook_event_name: 'SessionStart',
        source: 'startup',
        session_id: fixture.session,
        cwd: standalone.workspaceDir,
        transcript_path: fixture.leadFile,
      });
      await sendHookEvent(standalone.hookServerConfig, {
        hook_event_name: 'PreToolUse',
        session_id: fixture.session,
        tool_name: 'Read',
        tool_input: { file_path: '/synthetic/work.ts' },
      });
      const identities = await expectCast(page);
      await sendHookEvent(standalone.hookServerConfig, {
        hook_event_name: 'TaskCompleted',
        session_id: fixture.session,
        teammate_name: 'developer',
        task_subject: 'Synthetic task',
      });
      await page.reload();
      expect(await expectCast(page)).toEqual(identities);
      fs.writeFileSync(
        fixture.configPath,
        JSON.stringify({
          ...fixture.config,
          members: fixture.config.members.filter((m) => m.name === 'team-lead'),
        }),
      );
      await expectOverlayCount(page, 1);
      for (const role of ['developer', 'security', 'qa'])
        await expect(
          getAgentOverlays(page).filter({ has: page.getByText(role, { exact: true }) }),
        ).toHaveCount(0);
      const director = getOverlayByAgentId(page, Number(identities.LEAD));
      await expect(director).toHaveCount(1);
      await expect(director).toBeVisible();
      await expect(getAgentOverlays(page).getByText('LEAD', { exact: true })).toHaveCount(0);
      await sendHookEvent(standalone.hookServerConfig, {
        hook_event_name: 'PreToolUse',
        session_id: fixture.session,
        tool_name: 'Read',
        tool_input: { file_path: '/synthetic/routing.ts' },
      });
      await expect(director).toContainText('Reading routing.ts');
      await expect(getAgentOverlays(page).getByText('LEAD', { exact: true })).toHaveCount(0);
      fs.writeFileSync(fixture.configPath, JSON.stringify(fixture.config));
      const reactivated = await expectCast(page);
      expect(reactivated.LEAD).toBe(identities.LEAD);
    });
  }
});

/** Visible role labels identify each character; count and distinct IDs catch
 * ghosts/duplicates without relying on backend internals or palette choices. */
async function expectCast(page: Page): Promise<Record<string, string>> {
  await expectOverlayCount(page, 4);
  const identities: Record<string, string> = {};
  for (const role of ['LEAD', 'developer', 'security', 'qa']) {
    const overlay = getAgentOverlays(page).filter({ has: page.getByText(role, { exact: true }) });
    await expect(overlay).toHaveCount(1);
    await expect(overlay).toBeVisible();
    identities[role] = (await overlay.getAttribute('data-agent-id'))!;
    if (role !== 'LEAD') await expect(overlay.getByText('LEAD', { exact: true })).toHaveCount(0);
  }
  expect(new Set(Object.values(identities)).size).toBe(4);
  return identities;
}
