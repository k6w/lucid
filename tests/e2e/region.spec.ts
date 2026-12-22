import { expect, hudStatus, loadSample, openClassicalStudio, pixelStats, sample, test, uploadFile, useWiener, type Page, type Rect } from './helpers';

/** Drags a box over the image with the real mouse, from/to fractions of the displayed image. */
async function drawRegion(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.getByRole('button', { name: 'Region', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Region', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const box = (await page.getByRole('img', { name: 'Original image' }).boundingBox())!;
  const at = ([fx, fy]: [number, number]) => [box.x + box.width * fx, box.y + box.height * fy] as const;
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]), { steps: 4 });
  await page.mouse.move(...at(to), { steps: 4 });
  await page.mouse.up();
}

async function regionFields(page: Page): Promise<Rect> {
  const v = async (l: string) => Number(await page.getByLabel(l, { exact: true }).inputValue());
  return { x: await v('X'), y: await v('Y'), width: await v('Width'), height: await v('Height') };
}

test.describe('region', () => {
  test('only the drawn box is deblurred; Escape clears it', async ({ page }) => {
    await page.goto('/#/studio');
    await loadSample(page, 'police');
    await useWiener(page);
    await expect.poll(() => hudStatus(page).textContent(), { timeout: 30_000 }).toMatch(/^Preview · /);

    await drawRegion(page, [0.3, 0.3], [0.6, 0.6]);
    await expect(page.getByText(/Deblurring this \d+ × \d+ px area only/)).toBeVisible();
    const region = await regionFields(page);
    expect(region.width).toBeGreaterThan(300);
    expect(region.height).toBeGreaterThan(200);
    expect(region.x).toBeGreaterThan(400);

    // A region render runs at full resolution and is composited over the original.
    await expect.poll(async () => (await pixelStats(page, region)).width, { timeout: 30_000 }).toBe(1920);
    await expect.poll(async () => (await pixelStats(page, region)).inside, { timeout: 30_000 }).toBeGreaterThan(2);
    const s = await pixelStats(page, region);
    expect(s.outsideMax, 'pixels outside the region are the original').toBeLessThanOrEqual(1);
    expect(s.outside).toBeLessThan(0.05);

    // A full render honours it too and the filmstrip records it.
    await page.getByRole('button', { name: 'Render full quality' }).click();
    await expect(page.getByLabel('Rendered passes').getByRole('button')).toHaveCount(2, { timeout: 60_000 });
    const full = await pixelStats(page, region);
    expect(full.outsideMax).toBeLessThanOrEqual(1);
    expect(full.inside).toBeGreaterThan(2);

    // Escape on the page clears the region and shows the whole frame again.
    await page.keyboard.press('Escape');
    await expect(page.getByText('Drag on the image to draw a box.')).toBeVisible();
    await expect(page.getByLabel('Width', { exact: true })).toBeDisabled();
    await expect.poll(async () => (await pixelStats(page, region)).outside, { timeout: 30_000 }).toBeGreaterThan(1);
  });

  test('Escape does not clear the region while a dialog is open', async ({ page }) => {
    await openClassicalStudio(page);
    await uploadFile(page, sample('police.jpg'));
    await expect(hudStatus(page)).toHaveText('No clear blur found', { timeout: 60_000 });
    await drawRegion(page, [0.2, 0.2], [0.5, 0.5]);
    const region = await regionFields(page);
    expect(region.width).toBeGreaterThan(300);

    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    expect(await regionFields(page), 'region survives Escape inside the dialog').toEqual(region);
    await expect(page.getByLabel('Width', { exact: true })).toBeEnabled();

    // With nothing open, Escape does clear it.
    await page.keyboard.press('Escape');
    await expect(page.getByLabel('Width', { exact: true })).toBeDisabled();
  });

  // Regression: the Batch dialog let Escape reach the region's window-level key handler, so closing
  // it also cleared the region.
  test('Escape that closes the Batch dialog does not clear the region', async ({ page }) => {
    await openClassicalStudio(page);
    await uploadFile(page, sample('police.jpg'));
    await expect(hudStatus(page)).toHaveText('No clear blur found', { timeout: 60_000 });
    await drawRegion(page, [0.2, 0.2], [0.5, 0.5]);
    const region = await regionFields(page);
    expect(region.width).toBeGreaterThan(300);

    await page.getByRole('button', { name: 'Batch' }).click();
    const batch = page.getByRole('dialog', { name: 'Batch' });
    await expect(batch).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(batch).toBeHidden();
    expect(await regionFields(page)).toEqual(region);
  });
});
