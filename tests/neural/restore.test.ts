import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PARAMS, type DeblurOptions, type NeuralInfo, type RgbaImage } from '../../src/engine/types';
import { restoreImage, type TileRunner } from '../../src/neural/restore';
import { busiestWindows, chooseScale, pickScale, sharpness } from '../../src/neural/scale';
import type { RunTile } from '../../src/neural/tiles';
import { rgbDiff } from '../engine/helpers';

const make = (width: number, height: number, f: (x: number, y: number) => number): RgbaImage => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([f(i % width, (i / width) | 0), 90, 120, 255], i * 4);
  return { width, height, data };
};
const checks = (cell: number) => (x: number, y: number) => ((((x / cell) | 0) + ((y / cell) | 0)) % 2 ? 230 : 20);
/** Smooth, so that resizing it back and forth changes little. */
const waves = (x: number, y: number) => 128 + 90 * Math.sin(x / 25) * Math.cos(y / 31);

const runner = (run: RunTile = async (t) => t.slice()): TileRunner & { run: ReturnType<typeof vi.fn<RunTile>> } => ({
  tile: 128, backend: 'wasm', model: 'fake', run: vi.fn(run),
});
const params = (scale: number, sharpen = 0) => ({ ...DEFAULT_PARAMS, scale, sharpen });

describe('working scale', () => {
  it('scores a crisp picture above a soft one', () => {
    expect(sharpness(make(64, 64, checks(4)))).toBeGreaterThan(5 * sharpness(make(64, 64, waves)));
  });

  it('keeps the larger scale unless a smaller one is clearly sharper', () => {
    expect(pickScale([{ scale: 1, score: 100 }, { scale: 0.7, score: 102 }])).toBe(1);
    expect(pickScale([{ scale: 1, score: 100 }, { scale: 0.7, score: 120 }, { scale: 0.5, score: 121 }])).toBe(0.7);
    expect(pickScale([{ scale: 1, score: 0 }, { scale: 0.7, score: 0 }])).toBe(1);
  });

  it('probes where the detail is, without overlap', () => {
    const img = make(600, 400, (x, y) => (x > 400 && y > 250 ? checks(4)(x, y) : 128));
    const [a, b] = busiestWindows(img, 96, 2);
    expect(a!.x + 96).toBeGreaterThan(400);
    expect(a!.y + 96).toBeGreaterThan(250);
    expect(Math.abs(a!.x - b!.x) >= 96 || Math.abs(a!.y - b!.y) >= 96).toBe(true);
  });

  it('goes down in scale when the network only succeeds there', async () => {
    // Stands in for a long smear: full-size tiles come back flat, reduced ones come back as they are.
    let call = 0;
    const run: RunTile = async (t) => (call++ < 2 ? new Float32Array(t.length).fill(0.5) : t.slice());
    expect(await chooseScale(make(600, 400, checks(10)), 128, run)).toBeLessThan(1);
  });
});

describe('restoreImage', () => {
  const img = make(500, 300, waves);
  const go = async (r: TileRunner, scale: number, options: DeblurOptions = {}) => {
    let info: NeuralInfo | undefined;
    const out = await restoreImage(img, params(scale), { ...options, onInfo: (i) => (info = i) }, async () => r);
    return { out, info };
  };

  it.each([1, 0.7, 0.5, 0.35])('returns the full size at scale %f', async (scale) => {
    const { out, info } = await go(runner(), scale);
    expect([out.width, out.height]).toEqual([500, 300]);
    expect(rgbDiff(out, img).mean).toBeLessThan(1);
    expect(info).toEqual({ scale, backend: 'wasm', model: 'fake' });
  });

  it('returns a region at its own size and position', async () => {
    const region = { x: 180, y: 90, width: 120, height: 77 };
    const { out } = await go(runner(), 0.5, { region });
    expect([out.width, out.height]).toEqual([120, 77]);
    const want = make(120, 77, (x, y) => waves(x + 180, y + 90));
    expect(rgbDiff(out, want).mean).toBeLessThan(1.5);
  });

  it('limits a preview to maxSide', async () => {
    const { out } = await go(runner(), 1, { maxSide: 250 });
    expect([out.width, out.height]).toEqual([250, 150]);
  });

  it('measures an image once and reuses the scale', async () => {
    const phases: string[] = [];
    const picture = make(400, 300, checks(7));
    const run = () => restoreImage(picture, params(0), { onPhase: (p) => phases.push(p.phase) }, async () => runner());
    await run();
    expect(phases).toContain('measure');
    phases.length = 0;
    await run();
    expect(phases).not.toContain('measure');
  });

  it('stops between tiles when cancelled', async () => {
    const ac = new AbortController();
    const r = runner(async (t) => {
      ac.abort();
      return t.slice();
    });
    await expect(go(r, 1, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(r.run).toHaveBeenCalledTimes(1);
  });
});
