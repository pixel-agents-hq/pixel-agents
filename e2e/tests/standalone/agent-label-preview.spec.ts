import type { Locator } from '@playwright/test';

import { expect, test } from '../../fixtures/standalone';
import {
  isSwitchOn,
  LABEL_PART_NAMES,
  LABEL_STATUS_ROW_NAME,
  LABEL_STATUS_ROWS,
  type LabelStatusRow,
  openSettings,
  openSettingsCategory,
  PERMISSION_BUBBLE_LABEL,
  setSettings,
  settingsRow,
  settingsSwitch,
  settingsWindow,
} from '../../helpers/webview';

/**
 * Settings → Agents → Labels, the Agent Labels page, and the preview at its
 * top: two sample characters at their desks, one at rest and one hovered,
 * each wearing its label as the office would draw it under the current
 * setting, and a status picker under them.
 */

/** Switch the resting label on or off in a status, on the open Agent Labels page. */
async function restIn(page: Locator, status: LabelStatusRow, on: boolean): Promise<void> {
  const toggle = settingsSwitch(page, LABEL_STATUS_ROW_NAME[status]);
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

/** Every row of the Agent Labels page, top to bottom. */
const LABEL_ROWS = [
  ...LABEL_STATUS_ROWS.map((status) => LABEL_STATUS_ROW_NAME[status]),
  PERMISSION_BUBBLE_LABEL,
  'Resting Parts',
  'Hovered Parts',
  'Label Size',
  'Resting Opacity',
  'Reset Agent Labels',
];

test.describe('Standalone / Agent Labels page', () => {
  test('Labels, under Agents, opens the Agent Labels page; the Agents page holds none of it @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const window = await openSettings(page);
    const labels = await openSettingsCategory(window, 'agent-labels');
    await expect(labels.getByRole('heading', { name: 'Agent Labels', exact: true })).toBeVisible();
    await expect(labels.getByTestId('agent-label-preview')).toHaveCount(1);
    for (const name of LABEL_ROWS) await expect(settingsRow(labels, name)).toHaveCount(1);

    // The four statuses are the cases of one line, set in under it: a name
    // and a switch each, nothing more.
    const statuses = labels.getByRole('group', { name: 'Show agent labels when:', exact: true });
    await expect(statuses).toBeVisible();
    const cases = LABEL_STATUS_ROWS.map((status) => LABEL_STATUS_ROW_NAME[status]);
    expect(
      await statuses
        .locator('[data-testid="settings-row"]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-name'))),
    ).toEqual(cases);
    for (const name of cases) {
      const row = settingsRow(statuses, name);
      await expect(row).toHaveText(name);
      const inset = await row.evaluate(
        (el, page) => el.getBoundingClientRect().left - page!.getBoundingClientRect().left,
        await labels.elementHandle(),
      );
      expect(inset).toBeGreaterThan(0);
    }
    // The bubble's switch follows the group, at the page's edge.
    await expect(statuses.locator(`[data-name="${PERMISSION_BUBBLE_LABEL}"]`)).toHaveCount(0);

    const agents = await openSettingsCategory(window, 'agents');
    await expect(settingsRow(agents, 'Permission Mode')).toBeVisible();
    await expect(agents.getByTestId('agent-label-preview')).toHaveCount(0);
    for (const name of LABEL_ROWS) await expect(settingsRow(agents, name)).toHaveCount(0);
  });
});

/** Scroll a Settings page to its foot. */
async function scrollToFoot(labels: Locator): Promise<void> {
  await labels.evaluate((el) => el.scrollTo(0, el.scrollHeight));
}

/**
 * The preview stands inside the page's visible box, above the row named
 * `rowName`. The three boxes are read in one go: the window slides as it
 * pops in, so boxes read one after another need not belong to one frame.
 */
async function expectPinnedAbove(labels: Locator, rowName: string): Promise<void> {
  const { visible, preview, row } = await labels.evaluate((el, name) => {
    const box = (node: Element | null) => {
      if (!node) throw new Error('no such element on the page');
      const r = node.getBoundingClientRect();
      return { y: r.y, height: r.height };
    };
    const rows = [...el.querySelectorAll('[data-testid="settings-row"]')];
    return {
      visible: box(el),
      preview: box(el.querySelector('[data-testid="agent-label-preview"]')),
      row: box(rows.find((r) => r.getAttribute('data-name') === name) ?? null),
    };
  }, rowName);
  expect(preview.y).toBeGreaterThanOrEqual(visible.y - 1);
  expect(preview.y + preview.height).toBeLessThanOrEqual(visible.y + visible.height);
  expect(row.y).toBeGreaterThanOrEqual(preview.y + preview.height - 1);
  expect(row.y + row.height).toBeLessThanOrEqual(visible.y + visible.height + 1);
}

test.describe('Standalone / agent label preview, pinned', () => {
  test('scrolled to its last row, the page keeps the preview in view, and it follows a change made down there @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const labels = await openSettings(page, 'agent-labels');
    const hovered = sample(labels, 'hovered');
    await expect(hovered.getByText('Editing App.tsx')).toBeVisible();

    await scrollToFoot(labels);
    await expect(labels.evaluate((el) => el.scrollTop)).resolves.toBeGreaterThan(0);
    await expectPinnedAbove(labels, 'Reset Agent Labels');

    // Activity switched off in the hovered parts, down at the foot: the
    // hovered sample's label loses it at once, still in view.
    await labels
      .getByRole('group', { name: 'Hovered Parts', exact: true })
      .getByRole('button', { name: 'Activity', exact: true })
      .click();
    await expect(hovered.getByText('Editing App.tsx')).toHaveCount(0);
    await expect(hovered.getByTestId('agent-overlay-origin')).toBeVisible();
    await scrollToFoot(labels);
    await expectPinnedAbove(labels, 'Reset Agent Labels');
  });
});

test.describe('Standalone / agent label preview', () => {
  test('the preview shows both forms, follows a changed setting and switches status @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const labels = await openSettings(page, 'agent-labels');
    const resting = sample(labels, 'resting');
    const hovered = sample(labels, 'hovered');
    for (const status of ['Active', 'Permission Request', 'Done'] as const) {
      await restIn(labels, status, true);
    }

    // Active, the picker's first status: both samples wear their label, the
    // resting one faint, the hovered one in full with every sample fact.
    await expect(previewStatus(labels, 'Active')).toHaveAttribute('aria-checked', 'true');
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
    await restIn(labels, 'Active', false);
    await expect(resting.getByText('Editing App.tsx')).toHaveCount(0);
    await expect(labels.getByTestId('agent-label-preview-note')).toHaveText(
      'No label at rest while Active.',
    );
    await expect(hovered.getByText('Editing App.tsx')).toBeVisible();

    // A Permission request (still on at rest): both labels, as the office
    // words them.
    await previewStatus(labels, 'Permission Request').click();
    await expect(resting.getByText('Needs approval')).toBeVisible();
    await expect(hovered.getByText('Needs approval')).toBeVisible();

    // Done switched off: the resting sample shows no label in Done either.
    await previewStatus(labels, 'Done').click();
    await expect(resting.getByText('Idle')).toBeVisible();
    await restIn(labels, 'Done', false);
    await expect(resting.getByText('Idle')).toHaveCount(0);
    await expect(hovered.getByText('Idle')).toBeVisible();
  });
});

test.describe('Standalone / agent label preview, permission bubble', () => {
  test('in a Permission request, and waiting for input, the samples show the "…" speech bubble only while Show Permission Bubble is on @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const labels = await openSettings(page, 'agent-labels');
    await restIn(labels, 'Permission Request', true);
    await previewStatus(labels, 'Permission Request').click();
    const bubbles = labels.locator(
      '[data-testid="agent-label-preview-bubble"][data-bubble="permission"]',
    );
    const toggle = settingsSwitch(labels, PERMISSION_BUBBLE_LABEL);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(bubbles).toHaveCount(2);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(bubbles).toHaveCount(0);
    for (const form of ['resting', 'hovered'] as const) {
      await expect(sample(labels, form).getByText('Needs approval')).toBeVisible();
    }

    await toggle.click();
    await expect(bubbles).toHaveCount(2);

    // Waiting for input wears the same bubble, under the same switch; an
    // agent at work or done wears none.
    await previewStatus(labels, 'Waiting for Input').click();
    await expect(bubbles).toHaveCount(2);
    await toggle.click();
    await expect(bubbles).toHaveCount(0);
    await toggle.click();
    await expect(bubbles).toHaveCount(2);
    await previewStatus(labels, 'Active').click();
    await expect(bubbles).toHaveCount(0);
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
    const labels = await openSettings(page, 'agent-labels');
    const resting = sample(labels, 'resting');
    const hovered = sample(labels, 'hovered');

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
    const labels = await openSettings(page, 'agent-labels');
    for (const form of ['resting', 'hovered'] as const) {
      const box = await sample(labels, form).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
    }
    await expect(sample(labels, 'hovered').getByText('Editing App.tsx')).toBeVisible();
    // Reached from the list: Labels is indented under Agents there too.
    const entry = settingsWindow(page).getByTestId('settings-category-agent-labels');
    await expect(entry).toHaveCount(0);
    await settingsWindow(page).getByRole('button', { name: 'Back', exact: true }).tap();
    await expect(entry).toHaveAttribute('data-parent', 'agents');
    const agentsBox = await settingsWindow(page)
      .getByTestId('settings-category-agents')
      .boundingBox();
    const entryBox = await entry.boundingBox();
    expect(entryBox!.y).toBeGreaterThan(agentsBox!.y);
    await entry.tap();
    await expect(settingsWindow(page).getByTestId('settings-page-agent-labels')).toBeVisible();
    // Pinned there too, the rows passing under it.
    await scrollToFoot(labels);
    await expectPinnedAbove(labels, 'Reset Agent Labels');
    const overflows = await labels.evaluate((el) => {
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        if (node.scrollWidth > node.clientWidth) return true;
      }
      return false;
    });
    expect(overflows).toBe(false);
  });
});

/**
 * The preview's box, each sample's column and the first row's place, relative
 * to the page's top, read in one go at the page's top (the window slides as
 * it pops in, and a click further down scrolls the page).
 */
async function previewGeometry(labels: Locator) {
  return labels.evaluate((el) => {
    el.scrollTo(0, 0);
    const page = el.getBoundingClientRect();
    const box = (node: Element | null) => {
      if (!node) throw new Error('no such element on the page');
      const r = node.getBoundingClientRect();
      const round = (v: number) => Math.round(v * 10) / 10;
      return {
        x: round(r.x - page.x),
        y: round(r.y - page.y),
        width: round(r.width),
        height: round(r.height),
      };
    };
    return {
      preview: box(el.querySelector('[data-testid="agent-label-preview"]')),
      samples: [...el.querySelectorAll('[data-testid="agent-label-preview-sample"]')].map(box),
      firstRow: box(el.querySelector('[data-testid="settings-row"]')),
    };
  });
}

/** Tick exactly `parts` in a form's parts row, on the open Agent Labels page. */
async function chooseParts(labels: Locator, row: string, parts: readonly string[]): Promise<void> {
  const group = labels.getByRole('group', { name: row, exact: true });
  for (const part of LABEL_PART_NAMES) {
    const box = group.getByRole('button', { name: part, exact: true });
    const on = parts.includes(part);
    if ((await box.getAttribute('aria-pressed')) !== String(on)) await box.click();
    await expect(box).toHaveAttribute('aria-pressed', String(on));
  }
}

async function chooseSize(labels: Locator, size: string): Promise<void> {
  const option = settingsRow(labels, 'Label Size').getByRole('radio', { name: size, exact: true });
  await option.click();
  await expect(option).toHaveAttribute('aria-checked', 'true');
}

/**
 * The preview keeps one size and the rows one place whatever is changed:
 * each status, each size, every part or one, the permission bubble on or off,
 * the resting label off (its line showing).
 */
async function expectFixedSize(labels: Locator): Promise<void> {
  for (const status of LABEL_STATUS_ROWS) await restIn(labels, status, true);
  await chooseSize(labels, 'Large');
  await previewStatus(labels, 'Permission Request').click();
  const fixed = await previewGeometry(labels);
  expect(fixed.samples).toHaveLength(2);
  const same = async (what: string) =>
    expect(await previewGeometry(labels), `the preview moved: ${what}`).toEqual(fixed);

  for (const status of LABEL_STATUS_ROWS) {
    await previewStatus(labels, status).click();
    await same(`status ${status}`);
  }
  await previewStatus(labels, 'Permission Request').click();
  for (const size of ['Small', 'Normal', 'Large']) {
    await chooseSize(labels, size);
    await same(`size ${size}`);
  }
  const bubble = settingsSwitch(labels, PERMISSION_BUBBLE_LABEL);
  await bubble.click();
  await expect(bubble).toHaveAttribute('aria-checked', 'false');
  await same('the permission bubble off');
  await bubble.click();
  await expect(bubble).toHaveAttribute('aria-checked', 'true');
  for (const only of [['Status Dot'], ['Activity'], ['Context Gauge']]) {
    await chooseParts(labels, 'Resting Parts', only);
    await chooseParts(labels, 'Hovered Parts', only);
    await same(`only ${only[0]}`);
  }
  await chooseSize(labels, 'Small');
  await same('only the gauge, small');
  await restIn(labels, 'Permission Request', false);
  await expect(labels.getByTestId('agent-label-preview-note')).toBeVisible();
  await same('the resting label off');
}

test.describe('Standalone / agent label preview, fixed size', () => {
  test('no label setting and no status resizes the preview or moves its samples and the rows @area:standalone', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const labels = await openSettings(page, 'agent-labels');
    await expectFixedSize(labels);

    // Its columns hold the largest label whole: nothing truncated at the largest size.
    for (const status of LABEL_STATUS_ROWS) await restIn(labels, status, true);
    await chooseParts(labels, 'Resting Parts', LABEL_PART_NAMES);
    await chooseParts(labels, 'Hovered Parts', LABEL_PART_NAMES);
    await chooseSize(labels, 'Large');
    for (const status of LABEL_STATUS_ROWS) {
      await previewStatus(labels, status).click();
      const cut = await labels.evaluate((el) =>
        [...el.querySelectorAll('[data-testid="agent-label-preview-label"] span')].some(
          (span) => span.scrollWidth > span.clientWidth + 1,
        ),
      );
      expect(cut, `a label truncated in ${status}`).toBe(false);
    }
  });
});

test.describe('Standalone / agent label preview, fixed size on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, standaloneOptions: { viewport: PHONE } });

  test('in the phone form too, the preview keeps one size whatever the setting @area:mobile', async ({
    page,
    standalone,
  }) => {
    void standalone;
    const labels = await openSettings(page, 'agent-labels');
    await expectFixedSize(labels);
  });
});
