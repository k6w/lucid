import { expect, sampleBytes, test } from './helpers';

test.describe('landing page', () => {
  test('renders, the hero compare slider moves, and Open studio goes to the studio', async ({ page }) => {
    await page.mouse.move(40, 400);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Motion blur, undone.');
    await expect(page.getByRole('img', { name: 'People walking past a shop front, blurred by motion' })).toBeVisible();

    // Every image actually decoded.
    const broken = await page.locator('#site img').evaluateAll((imgs) =>
      imgs.filter((i) => !(i as HTMLImageElement).complete || (i as HTMLImageElement).naturalWidth === 0).length);
    expect(broken).toBe(0);

    const slider = page.getByRole('slider', { name: 'Compare blurred and restored' });
    // It opens with the line between the two halves of the headline, even under a resting mouse.
    await page.mouse.move(40, 400);
    await expect(slider).toHaveAttribute('aria-valuenow', /^5[5-9]$/);
    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;

    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 5 });
    const dragged = Number(await slider.getAttribute('aria-valuenow'));
    expect(dragged).toBeGreaterThan(75);
    expect(dragged).toBeLessThan(85);

    await slider.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(slider).toHaveAttribute('aria-valuenow', String(dragged - 2));

    await page.getByRole('link', { name: 'Open studio' }).click();
    await expect(page).toHaveURL(/#\/studio$/);
    await expect(page.getByRole('heading', { name: 'Drop a photo' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeHidden();
    await expect(page.getByRole('link', { name: 'Back to site' })).toBeVisible();

    await page.getByRole('link', { name: 'Back to site' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('a file dropped on the landing page opens in the studio', async ({ page }) => {
    await page.goto('/');
    const data = await page.evaluateHandle((b64) => {
      const d = new DataTransfer();
      d.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'x.jpg', { type: 'image/jpeg' }));
      return d;
    }, sampleBytes('menu_thumb.jpg').toString('base64'));
    await page.dispatchEvent('#site', 'dragover', { dataTransfer: data });
    await expect(page.locator('body')).toHaveClass(/\bover\b/);
    await page.dispatchEvent('#site', 'drop', { dataTransfer: data });
    await expect(page).toHaveURL(/#\/studio$/);
    await expect(page.locator('#hDim')).toHaveText('282 × 320');
    await expect(page.locator('body')).not.toHaveClass(/\bover\b/);
  });
});
