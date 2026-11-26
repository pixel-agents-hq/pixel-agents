import type { Locator } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import { isSwitchOn, openSettings, setSettings, settingsSwitch } from '../../helpers/webview';

/**
 * The agent label preview at the top of Settings → Agents → Agent Labels:
 * two sample characters, one at rest and one hovered, each wearing its label
 * as the office would draw it under the current setting, and a status picker
 * under them.
 */

/** Switch the resting label on or off in a status, on the open Agents page. */
async function restIn(page: Locator, status: string, on: boolean): Promise<void> {
  const toggle = settingsSwitch(page, status);
  if ((await isSwitchOn(toggle)) !== on) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
}

function sample(page: Locator, form: 'resting' | 'hovered'): Locator {
  return page.locator(`[data-testid="agent-label-preview-sample"][data-form="${form}"]`);
}

/** The picker's option for a status, by its name. */
function previewStatus(page: Locator, name: string): Locator {
  return page
    .getByRole('radiogroup', { name: 'Preview Status' })
    .getByRole('radio', { name, exact: true });
}

const PHONE = { width: 390, height: 844 };

test.describe('Standalone / agent label preview', () => {
  test('the preview shows both forms, follows a changed setting and switches status @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const agents = await openSettings(page, 'agents');
    const resting = sample(agents, 'resting');
    const hovered = sample(agents, 'hovered');
    for (const status of ['Active', 'Permission Request', 'Done']) {
      await restIn(agents, status, true);
    }

    // Active, the picker's first status: both samples wear their label, the
    // resting one faint, the hovered one in full with every sample fact.
    await expect(previewStatus(agents, 'Active')).toHaveAttribute('aria-checked', 'true');
    await expect(resting.getByText('Editing App.tsx')).toBeVisible();
    await expect(
      resting.getByTestId('agent-label-preview-label').locator(':scope > div'),
    ).toHaveCSS('opacity', '0.75');
    await expect(hovered.getByText('Editing App.tsx')).toBeVisible();
    await expect(hovered.getByText('LEAD')).toBeVisible();
    await expect(hovered.getByTestId('agent-overlay-origin')).toContainText('my-app · Scout');
    await expect(hovered.getByTestId('agent-overlay-worktree')).toBeVisible();
    await expect(hovered.getByTestId('context-gauge')).toBeVisible();

    // Active switched off: the resting sample loses its label at once and the
    // page says so; the hovered one keeps its own.
    await restIn(agents, 'Active', false);
    await expect(resting.getByText('Editing App.tsx')).toHaveCount(0);
    await expect(agents.getByTestId('agent-label-preview-note')).toHaveText(
      'No label at rest while Active.',
    );
    await expect(hovered.getByText('Editing App.tsx')).toBeVisible();

    // A Permission request (still on at rest): both labels, as the office
    // words them.
    await previewStatus(agents, 'Permission Request').click();
    await expect(resting.getByText('Needs approval')).toBeVisible();
    await expect(hovered.getByText('Needs approval')).toBeVisible();

    // Done switched off: the resting sample shows no label in Done either.
    await previewStatus(agents, 'Done').click();
    await expect(resting.getByText('Idle')).toBeVisible();
    await restIn(agents, 'Done', false);
    await expect(resting.getByText('Idle')).toHaveCount(0);
    await expect(hovered.getByText('Idle')).toBeVisible();
  });
});

test.describe('Standalone / agent label preview, gauge only', () => {
  test('a label whose only part is the context gauge is the bar alone, with no empty box @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    await setSettings(page, {
      labelsAtRest: ['Active'],
      labelParts: { resting: ['Context Gauge'], hovered: ['Activity', 'Context Gauge'] },
    });
    const agents = await openSettings(page, 'agents');
    const resting = sample(agents, 'resting');
    const hovered = sample(agents, 'hovered');

    // At rest: the gauge, and no box above it.
    await expect(resting.getByTestId('context-gauge')).toBeVisible();
    await expect(resting.getByTestId('agent-label-box')).toHaveCount(0);
    // Hovered: the activity in its box, the gauge under it.
    await expect(hovered.getByTestId('agent-label-box')).toContainText('Editing App.tsx');
    await expect(hovered.getByTestId('context-gauge')).toBeVisible();
  });
});

test.describe('Standalone / agent label preview on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, standaloneOptions: { viewport: PHONE } });

  test('the preview fits the phone form of Settings with no sideways scroll @area:mobile', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const agents = await openSettings(page, 'agents');
    for (const form of ['resting', 'hovered'] as const) {
      const box = await sample(agents, form).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
    }
    await expect(sample(agents, 'hovered').getByText('Editing App.tsx')).toBeVisible();
    const overflows = await agents.evaluate((el) => {
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        if (node.scrollWidth > node.clientWidth) return true;
      }
      return false;
    });
    expect(overflows).toBe(false);
  });
});
