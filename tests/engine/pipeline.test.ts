import { describe, expect, it } from 'vitest';
import { cropImage, resizeLanczos } from '../../src/engine/imageops';
import { blurImage, deblurImage } from '../../src/engine/pipeline';
import { DEFAULT_PARAMS, type BlurKind, type DeblurParams, type Method } from '../../src/engine/types';
import { caseOf, psnr, rgbaFixture, rgbDiff } from './helpers';

interface PyDeblur {
  kind: BlurKind;
  size: number;
  angle: number;
  method: Method;
  strength?: number;
  iters?: number;
  sharpen?: number;
  max_side?: number;
}

function paramsOf(c: PyDeblur): DeblurParams {
  return {
    ...DEFAULT_PARAMS,
    kind: c.kind,
    size: c.size,
    angle: c.angle,
    method: c.method,
    strength: c.strength ?? 0.01,
    iterations: c.iters ?? 30,
    sharpen: c.sharpen ?? 0,
  };
}

const blurred = rgbaFixture('blur_motion');

/**
 * End-to-end tolerance on 8-bit output: the float results agree to ~1e-6 (see solvers.test),
 * but the final (clip * 255).astype(uint8) truncates, so a value within 1e-6 of an integer
 * level can land on either side. Allowed: max difference 1 level, on under 1% of samples.
 */
describe('deblurImage against the Python reference', () => {
  for (const name of ['deblur_wiener', 'deblur_tikhonov', 'deblur_rl', 'deblur_gaussian_wiener', 'deblur_sharpen', 'deblur_maxside']) {
    it(`${name} matches to within 1 level`, async () => {
      const c = caseOf<PyDeblur>(name);
      const got = await deblurImage(blurred, paramsOf(c), { maxSide: c.max_side });
      const d = rgbDiff(got, rgbaFixture(name));
      expect(d.max).toBeLessThanOrEqual(1);
      expect(d.over1).toBe(0);
      expect(d.mean).toBeLessThan(0.01);
    });
  }
});

describe('Pillow ports', () => {
  it('LANCZOS downscale matches Pillow exactly', () => {
    const got = resizeLanczos(rgbaFixture('crop'), 48, 32);
    expect(rgbDiff(got, rgbaFixture('resize_48')).max).toBe(0);
  });

  it('blur matches the reference blur() to within 1 level', () => {
    for (const name of ['blur_motion', 'blur_gaussian']) {
      const c = caseOf<{ kind: BlurKind; size: number; angle: number }>(name);
      const got = blurImage(rgbaFixture('crop'), c);
      const d = rgbDiff(got, rgbaFixture(name));
      expect(d.max).toBeLessThanOrEqual(1);
      expect(d.mean).toBeLessThan(0.01);
    }
  });
});

describe('deblur behaviour', () => {
  const sharp = rgbaFixture('crop');
  const kernel = { kind: 'motion' as const, size: 9, angle: 30 };

  // Gains measured with the Python reference on this crop: Wiener +2.5 dB, RL +3.5 dB,
  // Tikhonov +1.5 dB (its Laplacian prior is weak at low frequencies).
  it.each([
    ['wiener', 0.02, 2],
    ['rl', 0, 2],
    ['tikhonov', 0.1, 1],
  ] as const)('%s improves PSNR of a blurred image', async (method, strength, gain) => {
    const blurredImg = blurImage(sharp, kernel);
    const restored = await deblurImage(blurredImg, { ...DEFAULT_PARAMS, ...kernel, method, strength });
    expect(psnr(restored, sharp)).toBeGreaterThan(psnr(blurredImg, sharp) + gain);
  });

  it('keeps the input alpha channel', async () => {
    const img = { ...sharp, data: new Uint8ClampedArray(sharp.data) };
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = i % 7 === 0 ? 0 : 200;
    const out = await deblurImage(img, { ...DEFAULT_PARAMS, method: 'wiener', ...kernel });
    for (let i = 3; i < img.data.length; i += 4) expect(out.data[i]).toBe(img.data[i]);
  });

  it('noise is seeded: same seed, same image; different seed, different image', () => {
    const a = blurImage(sharp, kernel, 0.02, 1);
    const b = blurImage(sharp, kernel, 0.02, 1);
    const c = blurImage(sharp, kernel, 0.02, 2);
    expect(rgbDiff(a, b).max).toBe(0);
    expect(rgbDiff(a, c).max).toBeGreaterThan(0);
    // std-dev 0.02 => about 5 grey levels of difference from the noiseless blur
    const clean = blurImage(sharp, kernel);
    expect(rgbDiff(a, clean).mean).toBeGreaterThan(2.5);
    expect(rgbDiff(a, clean).mean).toBeLessThan(6);
  });
});

describe('region and maxSide', () => {
  const params: DeblurParams = { ...DEFAULT_PARAMS, kind: 'motion', size: 9, angle: 30, method: 'wiener', strength: 0.01 };

  it('a region returns an image of the region size close to the same area of a full render', async () => {
    const big = rgbaFixture('estimate_input'); // 240 x 160, larger than region + context
    const full = await deblurImage(big, params);
    const region = { x: 100, y: 60, width: 50, height: 40 };
    const part = await deblurImage(big, params, { region });
    expect([part.width, part.height]).toEqual([50, 40]);
    const ref = cropImage(full, region);
    // the region sees real neighbouring pixels, so it differs from the full render only
    // through the far-away padding
    const d = rgbDiff(part, ref);
    expect(d.mean).toBeLessThan(0.5);
    expect(d.max).toBeLessThan(12);
  });

  it('clamps a region that sticks out of the image and rejects one that misses it', async () => {
    const part = await deblurImage(blurred, params, { region: { x: 80, y: 50, width: 100, height: 100 } });
    expect([part.width, part.height]).toEqual([16, 14]);
    await expect(deblurImage(blurred, params, { region: { x: 200, y: 0, width: 10, height: 10 } })).rejects.toThrow(RangeError);
  });

  it('maxSide downscales the longer side and leaves smaller images alone', async () => {
    const small = await deblurImage(blurred, params, { maxSide: 48 });
    expect([small.width, small.height]).toEqual([48, 32]);
    const same = await deblurImage(blurred, params, { maxSide: 500 });
    expect([same.width, same.height]).toEqual([96, 64]);
  });

  it('a downscaled render is recomputed when the pixels change, not served from a stale cache', async () => {
    const other = rgbaFixture('blur_gaussian'); // same 96 x 64 size, different content
    const a = await deblurImage(blurred, params, { maxSide: 48 });
    const b = await deblurImage(other, params, { maxSide: 48 });
    const again = await deblurImage(blurred, params, { maxSide: 48 });
    expect(rgbDiff(a, b).max).toBeGreaterThan(0);
    expect(rgbDiff(a, again).max).toBe(0);
    expect(rgbDiff(a, rgbaFixture('deblur_maxside')).max).toBeLessThanOrEqual(1);
  });

  it('maxSide applies to the region', async () => {
    const out = await deblurImage(blurred, params, { region: { x: 0, y: 0, width: 80, height: 40 }, maxSide: 40 });
    expect([out.width, out.height]).toEqual([40, 20]);
  });
});

describe('progress and abort', () => {
  const params: DeblurParams = { ...DEFAULT_PARAMS, kind: 'motion', size: 9, angle: 30, method: 'rl', iterations: 10 };

  it('reports increasing progress ending at 1', async () => {
    const seen: number[] = [];
    await deblurImage(blurred, params, { onProgress: (f) => seen.push(f) });
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.every((v, i) => i === 0 || v >= seen[i - 1]!)).toBe(true);
    expect(seen.at(-1)).toBe(1);
  });

  it('rejects with an AbortError when the signal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(deblurImage(blurred, params, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('stops between iterations when aborted mid-run', async () => {
    const ac = new AbortController();
    let calls = 0;
    const run = deblurImage(blurred, params, {
      signal: ac.signal,
      onProgress: () => {
        if (++calls === 3) ac.abort();
      },
    });
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(3);
  });
});
