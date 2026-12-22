import { expect, test } from './helpers';

test.describe('landing page', () => {
  test('renders, the hero compare slider moves, and Open studio goes to the studio', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Undo motion blur.');
    await expect(page.getByRole('img', { name: 'Restaurant menu board at night, blurred by camera shake' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What it cannot give back.' })).toBeAttached();

    // Both hero images actually decoded.
    const broken = await page.locator('#heroCmp img').evaluateAll((imgs) =>
      imgs.filter((i) => !(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0).length);
    expect(broken).toBe(0);

    const slider = page.getByRole('slider', { name: 'Compare blurred and restored' });
    await expect(slider).toHaveAttribute('aria-valuenow', '46');
    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;

    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const dragged = Number(await slider.getAttribute('aria-valuenow'));
    expect(dragged).toBeGreaterThan(75);
    expect(dragged).toBeLessThan(85);

    await slider.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveAttribute('aria-valuenow', String(dragged - 2));

    await page.getByRole('link', { name: 'Open studio' }).click();
    await expect(page).toHaveURL(/#\/studio$/);
    await expect(page.getByRole('heading', { name: 'Drop a blurred image' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeHidden();
    await expect(page.getByRole('link', { name: 'Back to site' })).toBeVisible();

    await page.getByRole('link', { name: 'Back to site' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
