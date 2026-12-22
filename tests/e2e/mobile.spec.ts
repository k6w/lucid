import { expect, hudStatus, openClassicalStudio, sample, test, uploadFile } from './helpers';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('narrow viewport: studio is usable and the More menu works', async ({ page }) => {
  await openClassicalStudio(page);
  await uploadFile(page, sample('police.jpg'));
  await expect(hudStatus(page)).toHaveText('No clear blur found', { timeout: 60_000 });

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no horizontal overflow').toBeLessThanOrEqual(0);

  // Wide-only toolbar buttons are folded away; the primary actions are still there.
  await expect(page.getByRole('button', { name: 'Fit', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Render full quality' })).toBeAttached();
  await expect(page.getByRole('button', { name: 'Detect blur' })).toBeAttached();

  const more = page.getByRole('button', { name: 'More' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  for (const name of ['Fit to window', 'Actual pixels', 'Open…', 'Keyboard shortcuts', 'Region', 'Batch'])
    await expect(page.getByRole('button', { name })).toBeVisible();

  await page.getByRole('button', { name: 'Actual pixels' }).click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#hZoom')).toHaveText('100%');

  await more.click();
  await page.getByRole('button', { name: 'Fit to window' }).click();
  await expect(page.locator('#hZoom')).not.toHaveText('100%');

  await more.click();
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(sheet).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();

  await more.click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open…' }).click();
  await (await chooser).setFiles([]);

  // Escape closes an open menu.
  await more.click();
  await page.keyboard.press('Escape');
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  // Region is reachable from the menu.
  await more.click();
  await page.getByRole('button', { name: 'Region' }).click();
  await more.click();
  await expect(page.getByRole('button', { name: 'Region', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
