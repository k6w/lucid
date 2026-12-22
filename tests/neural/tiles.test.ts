import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../../src/engine/types';
import { readTile, runTiled, tileCount, tileStarts, tileWeights, type RunTile } from '../../src/neural/tiles';
import { rng } from '../engine/helpers';

const noise = (width: number, height: number, seed = 1): RgbaImage => {
  const r = rng(seed);
  return { width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, () => r() * 256) };
};
const identity: RunTile = async (t) => t.slice();

describe('tiles', () => {
  it.each([[100, 384], [384, 384], [385, 384], [1000, 256], [4032, 384]])('covers %i px with %i px tiles', (length, tile) => {
    const starts = tileStarts(length, tile);
    expect(starts[0]).toBe(0);
    if (length > tile) expect(starts.at(-1)! + tile).toBe(length);
    // Neighbours always share at least the overlap, so no pixel relies on a tile's edge alone.
    for (let i = 1; i < starts.length; i++) expect(starts[i - 1]! + tile - starts[i]!).toBeGreaterThanOrEqual(63);
  });

  it.each([[385, 384], [700, 256], [1111, 256]])('gives every pixel a total weight of 1 (%i, %i)', (length, tile) => {
    const starts = tileStarts(length, tile);
    const sum = new Float64Array(length);
    tileWeights(length, tile, starts).forEach((w, i) => w.forEach((v, p) => starts[i]! + p < length && (sum[starts[i]! + p]! += v)));
    for (const v of sum) expect(v).toBeCloseTo(1, 5);
  });

  it('returns the input unchanged through an identity network, alpha included', async () => {
    for (const [w, h] of [[50, 30], [300, 130], [257, 256], [130, 700]] as const) {
      const img = noise(w, h);
      expect(await runTiled(img, 128, identity)).toEqual(img);
    }
  });

  it('repeats edge pixels beyond the border', () => {
    const img: RgbaImage = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 51, 255]) };
    const out = new Float32Array(12);
    readTile(img, 0, 0, 2, out);
    expect([...out]).toEqual([1, 1, 1, 1, 0, 0, 0, 0, ...Array(4).fill(Math.fround(0.2))]);
  });

  it('reports each tile and stops when the callback throws', async () => {
    let calls = 0;
    const stop = runTiled(noise(300, 300), 128, identity, () => {
      if (++calls === 3) throw new Error('stop');
    });
    await expect(stop).rejects.toThrow('stop');
    expect(calls).toBe(3);
    expect(tileCount(300, 300, 128)).toBe(16);
  });
});
