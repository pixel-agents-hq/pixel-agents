import fs from 'node:fs';
import path from 'node:path';

import { PNG } from 'pngjs';

import { expect, test } from '../../fixtures/standalone';
import { paintTile, readFurniture } from '../../helpers/editor';
import { buildSeedLayout } from '../../helpers/layout-seed';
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

/** One decor furniture `id` named `name` in `dir` (its manifest.json and image), or a manifest that does not parse. */
function writeFurniture(dir: string, id: string, name: string, manifest?: string): void {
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

/** A pack holding one decor furniture `id` named `name`, or a manifest that does not parse. */
function writePack(pack: string, id: string, name: string, manifest?: string): void {
  writeFurniture(path.join(pack, 'assets', 'furniture', id), id, name, manifest);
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

  test.describe('one furniture, no pack around it', () => {
    // Open floor, nothing placed: the linked item goes down on it.
    test.use({ standaloneOptions: { seedLayout: buildSeedLayout({ cols: 12, rows: 12 }) } });

    test('a furniture folder linked by path is listed as furniture and placed from the palette @area:standalone', async ({
      page,
      standalone,
    }) => {
      const folder = path.join(standalone.workspaceDir, 'solo-plant');
      writeFurniture(folder, 'E2E_PLANT', 'E2E Plant');

      const tab = await openSettings(page, 'external-assets');
      await tab.getByPlaceholder('Full path on the host').fill(folder);
      await tab.getByRole('button', { name: 'Add', exact: true }).click();

      const entry = settingsRow(tab, 'solo-plant');
      await expect(entry).toBeVisible({ timeout: ASSET_LOAD_TIMEOUT_MS });
      await expect(entry.getByText('linked furniture')).toBeVisible();
      await expect(entry.getByText('1 furniture', { exact: true })).toBeAttached();
      await expect(entry.getByTestId('external-asset-thumbnail')).toHaveAttribute(
        'title',
        'E2E Plant',
      );

      // Placed from the editor's palette onto the floor.
      await closeSettings(page);
      await page.locator('button[title="Edit office layout"]').click();
      await page.locator('button[title="Place furniture"]').click();
      await page.getByRole('button', { name: 'Decor', exact: true }).click();
      await page.locator('button[title="E2E Plant"]').click();
      await paintTile(page.mainFrame(), 5, 5);
      await expect
        .poll(async () => (await readFurniture(page.mainFrame())).map((f) => f.type))
        .toContain('E2E_PLANT');
    });

    test('a path that is no asset is refused with the reason, and nothing is listed @area:standalone', async ({
      page,
      standalone,
    }) => {
      const notes = path.join(standalone.workspaceDir, 'notes.txt');
      fs.writeFileSync(notes, 'not art');

      const tab = await openSettings(page, 'external-assets');
      await tab.getByPlaceholder('Full path on the host').fill(notes);
      await tab.getByRole('button', { name: 'Add', exact: true }).click();

      await expect(tab.getByTestId('external-asset-refusal')).toContainText('PNG', {
        timeout: ASSET_LOAD_TIMEOUT_MS,
      });
      // The refused path is back in the field, to be corrected.
      await expect(tab.getByPlaceholder('Full path on the host')).toHaveValue(notes);
      await expect(tab.getByText('No external assets yet.')).toBeVisible();
    });
  });
});
