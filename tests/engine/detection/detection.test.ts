/**
 * Blur-detection accuracy over the evaluation set in tests/fixtures/detection (made by
 * reference/python/make_detection_fixtures.py: 90 crops of the sample photos, motion 8..45 px at
 * 12 directions, gaussian sigma 1.5..6, unblurred, light noise, JPEG and noisier variants).
 *
 * The set also has full-resolution cases: central 512 px patches of the full-size photos with a
 * gaussian blur, saved as JPEG quality 95 like the bundled samples.
 *
 * The thresholds guard against regressions; a second block checks that the estimator still beats
 * the straight port of the Python reference (legacy.ts) on every metric.
 * Run with --silent=false to see the full metric report.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { analyseBlur, estimateBlur } from '../../../src/engine/estimate';
import { estimateBlurLegacy } from '../../../src/engine/estimate/legacy';
import type { RgbaImage } from '../../../src/engine/types';
import { fullresCases } from './dataset';
import { type Metrics, type Row, formatMetrics, loadAll, run, score } from './metrics';

/** Each entry: metric, threshold, and whether higher is better. */
const THRESHOLDS: [keyof Metrics, number, 'min' | 'max'][] = [
  ['kindAccuracy', 0.95, 'min'],
  ['gaussianKindAccuracy', 0.9, 'min'],
  ['angleErrMedian', 1.5, 'max'],
  ['angleErrP90', 4, 'max'],
  ['lengthRelErrMedian', 0.03, 'max'],
  ['lengthRelErrP90', 0.1, 'max'],
  ['sigmaRelErrMedian', 0.06, 'max'],
  ['sigmaRelErrP90', 0.15, 'max'],
  ['sharpFalsePositive', 0, 'max'],
  ['sharpConfidenceMean', 0.15, 'max'],
];

const meets = (m: Metrics, [key, limit, dir]: (typeof THRESHOLDS)[number]) => (dir === 'min' ? m[key] >= limit : m[key] <= limit);

let rows: Row[];
let m: Metrics;
beforeAll(() => {
  rows = run((img) => estimateBlur(img));
  m = score(rows);
  console.log(formatMetrics('estimateBlur', m));
}, 120_000);

describe('blur detection on the evaluation set', () => {

  it.each(THRESHOLDS)('%s within %s (%s)', (...t) => {
    expect(meets(m, t), `${t[0]} = ${m[t[0]]}`).toBe(true);
  });

  it('keeps confidence high on blurred images', () => {
    expect(m.blurConfidenceMean).toBeGreaterThan(0.7);
  });

  it('calls the gaussian-blurred sign (an anisotropic scene) gaussian', () => {
    for (const r of rows.filter((r) => r.c.source.startsWith('sign') && r.c.kind === 'gaussian')) {
      expect(r.e.kind, r.c.file).toBe('gaussian');
      expect(Math.abs(r.e.size - r.c.size) / r.c.size, r.c.file).toBeLessThan(0.2);
    }
  });

  it('has no long bias on short motion blurs', () => {
    const short = rows.filter((r) => r.c.kind === 'motion' && r.c.size <= 14);
    const bias = short.reduce((s, r) => s + (r.e.size - r.c.size) / r.c.size, 0) / short.length;
    expect(Math.abs(bias)).toBeLessThan(0.05);
    for (const r of short) expect(Math.abs(r.e.size - r.c.size) / r.c.size, r.c.file).toBeLessThan(0.15);
  });

  it('gives sharp images low confidence', () => {
    for (const r of rows.filter((r) => r.c.kind === 'none')) expect(r.e.confidence, r.c.file).toBeLessThan(0.2);
  });
});

describe('full-resolution JPEG gaussian blurs', () => {
  // The JPEG cut-off once hid the noise floor and halved sigma (sign sigma 4 read 1.9).
  const full = run((img) => estimateBlur(img), fullresCases);
  it.each(full.filter((r) => r.c.kind === 'gaussian').map((r) => [r.c.file, r] as const))('%s', (_, r) => {
    expect(r.e.kind).toBe('gaussian');
    expect(Math.abs(r.e.size - r.c.size) / r.c.size, `sigma ${r.e.size} vs ${r.c.size}`).toBeLessThan(0.1);
    expect(r.e.confidence).toBeGreaterThan(0.8);
  });

  it('gives the sharp JPEG low confidence', () => {
    for (const r of full.filter((r) => r.c.kind === 'none')) expect(r.e.confidence, r.c.file).toBeLessThan(0.2);
  });
});

describe('compared with the legacy estimator (straight port of the reference)', () => {
  it('beats it on every metric above', () => {
    const legacy = score(run((img) => estimateBlurLegacy(img)));
    console.log(formatMetrics('legacy', legacy));
    for (const [key, , dir] of THRESHOLDS) {
      const better = dir === 'min' ? m[key] > legacy[key] : m[key] < legacy[key];
      expect(better, `${key}: ${m[key]} vs legacy ${legacy[key]}`).toBe(true);
    }
  }, 120_000);
});

/** Opaque grey RGBA image of the given size from a per-pixel function. */
function grey(width: number, height: number, v: (x: number, y: number) => number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v(x, y);
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('edge cases', () => {
  it.each([
    [1, 1],
    [2, 3],
    [31, 200],
    [8, 8],
  ])('a %ix%i image returns finite values and confidence 0', (w, h) => {
    const e = estimateBlur(grey(w, h, (x, y) => (x * 37 + y * 91) % 256));
    expect(e.confidence).toBe(0);
    for (const v of [e.size, e.angle, e.confidence]) expect(Number.isFinite(v)).toBe(true);
  });

  it('a flat image returns confidence 0', () => {
    expect(estimateBlur(grey(300, 300, () => 128)).confidence).toBe(0);
  });

  it('estimates a 1920x1227 photo-sized image in reasonable time', () => {
    // mirror-tile a blurred crop so the image has real content at full size
    const src = loadAll().get('police1_motion_20_-90.png')!;
    const s = src.width;
    const at = (x: number, y: number) => {
      const fx = Math.floor(x / s) % 2 ? s - 1 - (x % s) : x % s;
      const fy = Math.floor(y / s) % 2 ? s - 1 - (y % s) : y % s;
      return src.data[(fy * s + fx) * 4]!;
    };
    const img = grey(1920, 1227, at);
    estimateBlur(img); // warm-up (JIT)
    const t = performance.now();
    const a = analyseBlur(img);
    const dt = performance.now() - t;
    // About 250 ms on a desktop; the bound only catches pathological slowdowns on slow machines.
    console.log(`1920x1227 estimate: ${dt.toFixed(0)} ms`);
    expect(dt).toBeLessThan(10_000);
    expect(a.patch).toBe(512);
    expect(a.estimate.kind).toBe('motion');
    expect(Math.abs(Math.abs(a.estimate.angle) - 90)).toBeLessThan(3);
    expect(Math.abs(a.estimate.size - 20)).toBeLessThan(2);
  }, 30_000);
});
