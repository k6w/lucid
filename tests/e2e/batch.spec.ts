import { downloadBytes, expect, hudStatus, openClassicalStudio, photo, pngSize, readZip, sample, test, uploadFile } from './helpers';

test('batch: two images, Wiener, zip with two PNGs and a manifest', async ({ page }) => {
  await openClassicalStudio(page);
  // A sharp photo leaves the engine (Wiener) and kernel in place and is quick to open.
  await uploadFile(page, sample('police.jpg'));
  await expect(hudStatus(page)).toHaveText('No clear blur found', { timeout: 60_000 });

  await page.getByRole('button', { name: 'Batch' }).click();
  const dialog = page.getByRole('dialog', { name: 'Batch' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('output')).toContainText('Wiener');

  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose images…' }).click();
  await (await chooser).setFiles([sample('police_blur.jpg'), photo('cafe_blur.jpg')]);
  await expect(dialog.getByRole('list').getByRole('listitem')).toHaveCount(2);

  await dialog.getByRole('button', { name: 'Run batch' }).click();
  await expect(dialog.getByRole('list').locator('[data-status=done]')).toHaveCount(2, { timeout: 90_000 });

  const { name, bytes } = await downloadBytes(page, () => dialog.getByRole('button', { name: /Download all/ }).click());
  expect(name).toMatch(/\.zip$/);
  const files = readZip(bytes);
  const names = [...files.keys()].sort();
  expect(names).toHaveLength(3);
  expect(names).toContain('manifest.json');
  const pngs = names.filter((n) => n.endsWith('.png'));
  expect(pngs).toEqual(['cafe_blur.png', 'police_blur.png']);
  expect(pngSize(files.get('police_blur.png')!)).toEqual({ width: 1920, height: 1227 });
  expect(pngSize(files.get('cafe_blur.png')!)).toEqual({ width: 1920, height: 1440 });

  const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8'));
  const entries = Array.isArray(manifest) ? manifest : manifest.files;
  expect(entries).toHaveLength(2);
  expect(entries.map((e: { source: string }) => e.source).sort()).toEqual(['cafe_blur.jpg', 'police_blur.jpg']);
  for (const e of entries) expect(e.settings.method).toBe('wiener');
});
