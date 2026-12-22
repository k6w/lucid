import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type Locator, type Page } from '@playwright/test';

export { expect };

export const sample = (name: string): string =>
  fileURLToPath(new URL(`../../public/samples/${name}`, import.meta.url));
/** Test-only photographs (see tests/e2e/photos/CREDITS.txt). */
export const photo = (name: string): string => fileURLToPath(new URL(`./photos/${name}`, import.meta.url));
export const sampleBytes = (name: string): Buffer => readFileSync(sample(name));
export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Every page error and console error fails the test that caused it. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error') problems.push(`console.error: ${m.text()}`);
      });
      page.on('response', (r) => {
        if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
      });
      await use(problems);
      expect(problems, 'uncaught page errors / console errors / failed requests').toEqual([]);
    },
    { auto: true },
  ],
});

export async function openStudio(page: Page): Promise<void> {
  await page.goto('/#/studio');
  await expect(page.getByRole('heading', { name: 'Drop a blurred image' })).toBeVisible();
}

/** Studio status line ("Preview · 1.2 s", "No clear blur found"). It is a role=status without a name. */
export const hudStatus = (page: Page): Locator => page.locator('#hState');

export async function loadSample(page: Page, name: 'street' | 'menu' | 'police'): Promise<void> {
  await page.locator(`.sthumbs [data-sample="${name}"]`).click();
  // Samples open on the neural engine; callers that test the classical ones switch and wait for their own preview.
  await expect(page.locator('#hDim')).toHaveText(/\d+ × \d+/, { timeout: 30_000 });
}

export async function uploadFile(page: Page, file: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose a file' }).click();
  await (await chooser).setFiles(file);
}

export const engine = (page: Page, name: 'Wiener' | 'R–Lucy' | 'Tikhonov'): Locator =>
  page.getByRole('radiogroup', { name: 'Solver' }).getByRole('radio', { name });

/** Opens the studio as a returning visitor whose last engine was Wiener, so uploads are measured. */
export async function openClassicalStudio(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('lucid.settings.v2', JSON.stringify({ method: 'wiener' })));
  await openStudio(page);
}

export async function useWiener(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'Engine' }).getByRole('radio', { name: 'Classical' }).click();
  await engine(page, 'Wiener').click();
  await expect(engine(page, 'Wiener')).toHaveClass(/\bon\b/);
}

/** The value in the "Blur kernel" readout next to a label (Type, Size, Angle, Match). */
export const readout = (page: Page, label: 'Type' | 'Size' | 'Angle' | 'Match'): Locator =>
  page.getByRole('term').filter({ hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::dd[1]');

export const num = (text: string | null): number => Number.parseFloat((text ?? '').replace(/[^\d.+-]/g, ''));

/** Runs a full-quality render and waits until it has been added to the filmstrip. */
export async function renderFull(page: Page): Promise<void> {
  const cells = page.getByLabel('Rendered passes').getByRole('button');
  const before = await cells.count();
  await page.getByRole('button', { name: 'Render full quality' }).click();
  await expect(cells).toHaveCount(before === 0 ? 2 : before + 1, { timeout: 60_000 });
  await expect(hudStatus(page)).toHaveText(/^Full quality · /);
}

export interface Rect { x: number; y: number; width: number; height: number }

export interface PixelStats {
  width: number;
  height: number;
  /** Mean absolute channel difference between result and original, inside / outside `rect`. */
  inside: number;
  outside: number;
  /** Largest single-channel difference outside `rect`. */
  outsideMax: number;
  /** Mean absolute horizontal gradient (luma) over the central half of the frame. */
  gradOriginal: number;
  gradResult: number;
}

/**
 * Compares the result canvas (#after) with the original image (#before) in the page, so no pixels
 * cross the wire. The original is drawn at the canvas size, so a downscaled preview is compared fairly.
 * `rect` is in canvas pixels (default: the whole frame counts as "inside").
 */
export function pixelStats(page: Page, rect?: Rect): Promise<PixelStats> {
  return page.evaluate((r) => {
    const after = document.querySelector<HTMLCanvasElement>('#after')!;
    const before = document.querySelector<HTMLImageElement>('#before')!;
    const { width: w, height: h } = after;
    const read = (draw: (c: CanvasRenderingContext2D) => void) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      draw(ctx);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const res = read((c) => c.drawImage(after, 0, 0));
    const org = read((c) => c.drawImage(before, 0, 0, w, h));
    const box = r ?? { x: 0, y: 0, width: w, height: h };
    let inSum = 0, inN = 0, outSum = 0, outN = 0, outMax = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inside = x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
        const i = (y * w + x) * 4;
        for (let k = 0; k < 3; k++) {
          const d = Math.abs(res[i + k]! - org[i + k]!);
          if (inside) { inSum += d; inN++; } else { outSum += d; outN++; if (d > outMax) outMax = d; }
        }
      }
    }
    const grad = (px: Uint8ClampedArray) => {
      const x0 = Math.floor(w / 4), x1 = Math.floor((3 * w) / 4), y0 = Math.floor(h / 4), y1 = Math.floor((3 * h) / 4);
      let sum = 0, n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1 - 1; x++) {
          const a = (y * w + x) * 4, b = a + 4;
          const la = 0.299 * px[a]! + 0.587 * px[a + 1]! + 0.114 * px[a + 2]!;
          const lb = 0.299 * px[b]! + 0.587 * px[b + 1]! + 0.114 * px[b + 2]!;
          sum += Math.abs(lb - la);
          n++;
        }
      }
      return sum / n;
    };
    return {
      width: w, height: h,
      inside: inN ? inSum / inN : 0, outside: outN ? outSum / outN : 0, outsideMax: outMax,
      gradOriginal: grad(org), gradResult: grad(res),
    };
  }, rect);
}

/** A cheap fingerprint of the result canvas, to tell "unchanged" from "changed". */
export function canvasSignature(page: Page): Promise<string> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#after')!;
    const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i += 7) h = Math.imul(h ^ d[i]!, 16777619);
    return `${c.width}x${c.height}:${h >>> 0}`;
  });
}

export function pngSize(png: Uint8Array): { width: number; height: number } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  expect(Array.from(png.subarray(0, 8)), 'PNG signature').toEqual(sig);
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

export async function downloadBytes(page: Page, click: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  const stream = await dl.createReadStream();
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(c as Buffer);
  return { name: dl.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

/** Reads a store-only ZIP (what Lucid writes) via its central directory. */
export function readZip(zip: Buffer): Map<string, Buffer> {
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip: no end-of-central-directory record');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28), extraLen = zip.readUInt16LE(p + 30), commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nameLen);
    if (method !== 0) throw new Error(`entry ${name} is compressed (method ${method})`);
    const data = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    out.set(name, zip.subarray(data, data + size));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
