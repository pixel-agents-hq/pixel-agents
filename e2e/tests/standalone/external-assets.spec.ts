import fs from 'node:fs';
import path from 'node:path';

import { PNG } from 'pngjs';

import { expect, test } from '../../fixtures/standalone';
import { closeSettings, openSettings, settingsRow } from '../../helpers/webview';

// The server reads the pack and re-sends the art and the list after the add;
// allow for a loaded machine.
const ASSET_LOAD_TIMEOUT_MS = 15_000;

/** A 16×16 PNG, every pixel opaque. */
function png(): Buffer {
  const image = new PNG({ width: 16, height: 16 });
  image.data.fill(180);
  return PNG.sync.write(image);
}

/** A pack holding one decor furniture `id` named `name`, or a manifest that does not parse. */
function writePack(pack: string, id: string, name: string, manifest?: string): void {
  const dir = path.join(pack, 'assets', 'furniture', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    manifest ??
      JSON.stringify({
        id,
        name,
        category: 'decor',
        type: 'asset',
        width: 16,
        height: 16,
        footprintW: 1,
        footprintH: 1,
      }),
  );
  fs.writeFileSync(path.join(dir, `${id}.png`), png());
}

test.describe('Standalone / External assets', () => {
  test('a pack linked by path is listed with what it gave, in the palette, and removed @area:standalone', async ({
    page,
    standalone,
  }) => {
    const pack = path.join(standalone.workspaceDir, 'lamp-pack');
    writePack(pack, 'E2E_LAMP', 'E2E Lamp');

    const tab = await openSettings(page, 'external-assets');
    await tab.getByPlaceholder('Full path on the host').fill(pack);
    await tab.getByRole('button', { name: 'Add', exact: true }).click();

    // Its entry: the full path, linked, the count and a thumbnail of what it loaded.
    const entry = settingsRow(tab, 'lamp-pack');
    await expect(entry).toBeVisible({ timeout: ASSET_LOAD_TIMEOUT_MS });
    await expect(entry.getByTitle(pack, { exact: true })).toBeVisible();
    await expect(entry.getByText('linked pack')).toBeVisible();
    // The count's number is drawn in the pixel font; its text is for screen readers.
    await expect(entry.getByText('1 furniture', { exact: true })).toBeAttached();
    await expect(entry.getByTestId('external-asset-thumbnail')).toHaveCount(1);
    await expect(entry.getByTestId('external-asset-thumbnail')).toHaveAttribute(
      'title',
      'E2E Lamp',
    );
    await expect(entry.getByTestId('external-asset-problem')).toHaveCount(0);

    // The item is in the editor's furniture palette at once.
    await closeSettings(page);
    await page.locator('button[title="Edit office layout"]').click();
    await page.locator('button[title="Place furniture"]').click();
    await page.getByRole('button', { name: 'Decor', exact: true }).click();
    await expect(page.locator('button[title="E2E Lamp"]')).toBeVisible();
    await page.locator('button[title="Edit office layout"]').click();

    // Removing it forgets the entry; the files stay.
    const again = await openSettings(page, 'external-assets');
    await again.getByRole('button', { name: 'Remove lamp-pack', exact: true }).click();
    await expect(settingsRow(again, 'lamp-pack')).toHaveCount(0, {
      timeout: ASSET_LOAD_TIMEOUT_MS,
    });
    await expect(again.getByText('No external assets yet.')).toBeVisible();
    expect(fs.existsSync(path.join(pack, 'assets', 'furniture', 'E2E_LAMP', 'manifest.json'))).toBe(
      true,
    );
  });

  test('a broken pack shows its problem @area:standalone', async ({ page, standalone }) => {
    const pack = path.join(standalone.workspaceDir, 'broken-pack');
    writePack(pack, 'E2E_BROKEN', 'Broken', '{ not json');

    const tab = await openSettings(page, 'external-assets');
    await tab.getByPlaceholder('Full path on the host').fill(pack);
    await tab.getByRole('button', { name: 'Add', exact: true }).click();

    const entry = settingsRow(tab, 'broken-pack');
    await expect(entry).toBeVisible({ timeout: ASSET_LOAD_TIMEOUT_MS });
    await expect(entry.getByText('Loaded nothing')).toBeVisible();
    await expect(entry.getByTestId('external-asset-problem')).toContainText('E2E_BROKEN');
  });
});
