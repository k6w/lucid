import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, hudStatus, openStudio, photo, test, uploadFile } from './helpers';

// The real network on a real photograph. CI has no GPU, so this is the CPU path there.
const DONE = /^Preview · (Short|Medium|Long|Very long) blur · /;
test.describe.configure({ timeout: 300_000 });

/** Mean absolute difference per channel between the result on screen and a PNG of the same size. */
const differenceFrom = (page: Page, file: string): Promise<number> =>
  page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]));
    const after = document.querySelector<HTMLCanvasElement>('#after')!;
    const { width: w, height: h } = after;
    if (bitmap.width !== w || bitmap.height !== h) throw new Error(`sizes differ: ${w}x${h}, ${bitmap.width}x${bitmap.height}`);
    const read = (image: CanvasImageSource) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const a = read(after), b = read(bitmap);
    let sum = 0;
    for (let i = 0; i < a.length; i++) if (i % 4 !== 3) sum += Math.abs(a[i]! - b[i]!);
    return sum / (w * h * 3);
  }, readFileSync(file).toString('base64'));

test('a photograph with real blur is restored exactly as the original PyTorch network does it', async ({ page }) => {
  await openStudio(page);
  await uploadFile(page, photo('menu_crop.png'));
  await expect(hudStatus(page)).toHaveText(DONE, { timeout: 150_000 });
  // The blurred input is 11.5 levels away from this reference on average.
  expect(await differenceFrom(page, photo('menu_crop_pytorch.png'))).toBeLessThan(1);
  await expect(page.getByRole('button', { name: /^Export/ })).toBeEnabled();
});

test.describe('hosted like GitHub Pages', () => {
  // A plain file server under a sub-path that sends no isolation headers.
  let server: Server;
  const types: Record<string, string> = {
    '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json',
  };
  test.use({ serviceWorkers: 'allow' });
  test.beforeAll(async () => {
    server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
      const file = path.startsWith('/lucid/') ? join('dist', path.slice(7) || 'index.html') : '';
      try {
        const { size } = statSync(file);
        res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'content-length': size });
        createReadStream(file).pipe(res);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  });
  test.afterAll(() => void server.close());

  test('works under a sub-path, gets CPU threads from the service worker, and then works offline', async ({ page, context }) => {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/lucid/#/studio`);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60_000 });
    await page.reload();
    expect(await page.evaluate(() => crossOriginIsolated), 'isolated, so WebAssembly may use threads').toBe(true);
    await uploadFile(page, photo('menu_crop.png'));
    await expect(hudStatus(page)).toHaveText(DONE, { timeout: 120_000 });

    await context.setOffline(true);
    await page.reload();
    await uploadFile(page, photo('menu_crop.png'));
    await expect(hudStatus(page)).toHaveText(DONE, { timeout: 60_000 });
  });
});
