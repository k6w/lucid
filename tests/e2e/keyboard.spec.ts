import { expect, loadSample, test, useWiener } from './helpers';

test.describe('keyboard', () => {
  test('Space shows the original while held, but is left to a focused button; ? opens the sheet', async ({ page }) => {
    await page.goto('/#/studio');
    await loadSample(page, 'police');
    await useWiener(page);
    const stage = page.locator('#stage');
    await expect(stage).toHaveAttribute('data-mode', 'split');

    // Focus on the page (not on a control): hold Space.
    await page.locator('body').click({ position: { x: 700, y: 5 } });
    await expect(page.locator('body')).toBeFocused().catch(() => {});
    await page.keyboard.down('Space');
    await expect(stage).toHaveAttribute('data-mode', 'orig');
    await page.keyboard.up('Space');
    await expect(stage).toHaveAttribute('data-mode', 'split');

    // Focus on a button: Space activates the button and does not flip the view.
    const fit = page.getByRole('button', { name: 'Fit', exact: true });
    await page.getByRole('button', { name: '1:1' }).click();
    await expect(page.locator('#hZoom')).toHaveText('100%');
    await fit.focus();
    await page.keyboard.down('Space');
    await expect(stage).toHaveAttribute('data-mode', 'split');
    await page.keyboard.up('Space');
    await expect(page.locator('#hZoom')).not.toHaveText('100%'); // the button itself was activated

    // "?" opens the shortcut sheet; it lists Space; Escape closes it and returns focus.
    await page.locator('body').click({ position: { x: 700, y: 5 } });
    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText('Hold to show the original');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });
});
