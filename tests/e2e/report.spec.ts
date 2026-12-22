import { downloadBytes, expect, loadSample, renderFull, sampleBytes, sha256, test, useWiener } from './helpers';

test('case report: JSON settings, PNG hash, and the Verify tab', async ({ page }) => {
  await page.goto('/#/studio');
  await loadSample(page, 'police');
  await useWiener(page);
  await renderFull(page);

  await page.getByRole('button', { name: 'Report', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Case report' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Case reference').fill('CASE-42');
  await dialog.getByLabel('Operator').fill('Tester');

  const json = await downloadBytes(page, () => dialog.getByRole('button', { name: 'Download data (JSON)' }).click());
  const png = await downloadBytes(page, () => dialog.getByRole('button', { name: 'Enhanced image (PNG)' }).click());
  expect(json.name).toMatch(/\.json$/);
  expect(png.name).toBe('police-enhanced.png');

  const report = JSON.parse(json.bytes.toString('utf8'));
  expect(report.schemaVersion).toBe(2);
  expect(report.case).toMatchObject({ reference: 'CASE-42', operator: 'Tester' });
  expect(report.settings).toMatchObject({ blurKind: 'motion', size: 26, angle: 4, method: 'wiener', scale: null, model: null, iterations: null, region: null });
  expect(typeof report.settings.strength).toBe('number');
  expect(report.original).toMatchObject({ fileName: 'police.jpg', width: 1920, height: 1227, sha256: sha256(sampleBytes('police_blur.jpg')) });
  expect(report.enhanced).toMatchObject({ width: 1920, height: 1227, mediaType: 'image/png', byteSize: png.bytes.length });
  expect(report.enhanced.sha256).toBe(sha256(png.bytes));

  await dialog.getByRole('tab', { name: 'Verify' }).click();
  await dialog.getByLabel(/Drop the report JSON/).setInputFiles([
    { name: json.name, mimeType: 'application/json', buffer: json.bytes },
    { name: png.name, mimeType: 'image/png', buffer: png.bytes },
  ]);
  const result = dialog.getByRole('status');
  await expect(result).toContainText('Match');
  await expect(result).toContainText('Matches the enhanced image');
  await expect(result).toContainText(report.enhanced.sha256);

  // The original file verifies as the original; a different image does not match.
  await dialog.getByLabel(/Drop the report JSON/).setInputFiles({ name: 'orig.jpg', mimeType: 'image/jpeg', buffer: sampleBytes('police_blur.jpg') });
  await expect(result).toContainText('Matches the original');
  await dialog.getByLabel(/Drop the report JSON/).setInputFiles({ name: 'other.jpg', mimeType: 'image/jpeg', buffer: sampleBytes('menu_blur.jpg') });
  await expect(result).toContainText('Does not match');
});
