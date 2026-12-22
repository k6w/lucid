import { basename } from 'node:path';
import {
  canvasSignature, downloadBytes, engine, expect, hudStatus, loadSample, num, openClassicalStudio, photo, pixelStats, pngSize, readout, renderFull, sample,
  test, uploadFile, useWiener,
} from './helpers';

test.describe('studio: sample, detection, render, export', () => {
  test('police sample: the preview differs from the original and is sharper', async ({ page }) => {
    await page.goto('/#/studio');
    await loadSample(page, 'police');
    await expect(page.locator('#hDim')).toHaveText('1920 × 1227');
    await expect(page.getByRole('img', { name: 'Original image' })).toBeVisible();
    await expect(page.getByLabel('Deblurred result')).toBeVisible();

    // Wiener keeps this quick; the sample itself starts on the neural engine.
    await useWiener(page);
    await expect.poll(() => hudStatus(page).textContent(), { timeout: 30_000 }).toMatch(/^Preview · /);

    const s = await pixelStats(page);
    expect(s.width).toBeLessThanOrEqual(640);
    expect(s.inside, 'result differs from the original').toBeGreaterThan(2);
    expect(s.gradResult, 'result is sharper').toBeGreaterThan(s.gradOriginal * 1.05);
  });

  for (const [file, size, angle] of [[sample('police_blur.jpg'), 26, 4], [photo('cafe_blur.jpg'), 16, 40]] as const) {
    test(`uploading ${basename(file)} detects ${size} px at ${angle}°`, async ({ page }) => {
      await openClassicalStudio(page);
      await uploadFile(page, file);
      await expect(hudStatus(page)).toHaveText(/^Preview · /, { timeout: 60_000 });

      await expect(readout(page, 'Type')).toHaveText('Motion');
      await expect(page.locator('#src')).toHaveText('Detected');
      expect(Math.abs(num(await readout(page, 'Size').textContent()) - size), 'size error (px)').toBeLessThanOrEqual(3);
      expect(Math.abs(num(await readout(page, 'Angle').textContent()) - angle), 'angle error (°)').toBeLessThanOrEqual(5);
      await expect(page.getByText(/No clear blur found, so/)).toBeHidden();

      const s = await pixelStats(page);
      expect(s.inside, 'the detected kernel was applied').toBeGreaterThan(2);
      expect(s.gradResult).toBeGreaterThan(s.gradOriginal);
    });
  }

  test('a sharp photo reports no clear blur and is left untouched', async ({ page }) => {
    await openClassicalStudio(page);
    await uploadFile(page, sample('police.jpg'));
    await expect(hudStatus(page)).toHaveText('No clear blur found', { timeout: 60_000 });
    await expect(page.getByText(/No clear blur found, so the image is shown as it is/)).toBeVisible();
    await expect(page.locator('#src')).toHaveText('No blur');

    const s = await pixelStats(page);
    expect(s.width).toBe(1920);
    expect(s.inside, 'canvas is the original').toBeLessThan(0.5);
    expect(s.outsideMax).toBe(0);
    // Nothing was rendered, so there is nothing to export or compare.
    await expect(page.getByRole('button', { name: /^Export/ })).toBeDisabled();
    await expect(page.getByLabel('Rendered passes').getByRole('button')).toHaveCount(0);
  });

  test('full render adds a filmstrip entry, enables Export, and Export saves a full-size PNG', async ({ page }) => {
    await page.goto('/#/studio');
    await loadSample(page, 'police');
    await useWiener(page);
    await renderFull(page);

    const strip = page.getByLabel('Rendered passes').getByRole('button');
    await expect(strip.nth(0)).toContainText('Original');
    await expect(strip.nth(1)).toContainText('1. Wiener');
    await expect(strip.nth(1)).toHaveAttribute('aria-pressed', 'true');

    const exportBtn = page.getByRole('button', { name: /^Export/ });
    await expect(exportBtn).toBeEnabled();
    const { name, bytes } = await downloadBytes(page, () => exportBtn.click());
    expect(name).toBe('lucid-police.png');
    expect(pngSize(bytes)).toEqual({ width: 1920, height: 1227 });

    // The full render is the full frame, sharper than the original.
    const s = await pixelStats(page);
    expect([s.width, s.height]).toEqual([1920, 1227]);
    expect(s.gradResult).toBeGreaterThan(s.gradOriginal * 1.05);
  });

  test('cancelling a full Richardson-Lucy render keeps the previous result and the UI usable', async ({ page }) => {
    await page.goto('/#/studio');
    await loadSample(page, 'police');
    // Get a quick Wiener preview on screen first: that is the "previous result".
    await useWiener(page);
    await expect(hudStatus(page)).toHaveText(/^Preview · /, { timeout: 60_000 });
    const preview = await canvasSignature(page);

    // Then a Richardson-Lucy job, made long enough to catch whatever the solver's speed.
    await engine(page, 'R–Lucy').click();
    await page.getByLabel('Iterations').fill('150');
    await page.getByRole('button', { name: 'Render full quality' }).click();
    const progress = page.getByRole('progressbar', { name: 'Full-quality render' });
    await expect(progress).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    await expect(progress).toBeHidden();
    await expect(hudStatus(page)).toHaveText('Render cancelled');
    await expect(page.getByRole('button', { name: 'Render full quality' })).toBeEnabled();
    expect(await canvasSignature(page), 'previous result still shown').toBe(preview);
    await expect(page.getByLabel('Rendered passes').getByRole('button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Export/ })).toBeEnabled();

    // Still usable: change engine and get a new preview.
    await engine(page, 'Tikhonov').click();
    await expect.poll(() => canvasSignature(page), { timeout: 30_000 }).not.toBe(preview);
    // And a later full render still completes.
    await renderFull(page);
  });
});
