import { describe, expect, it } from 'vitest';
import { ComplexFFT, RealFFT2D, fft2, isFastSize, nextFastSize } from '../../src/engine/fft';
import { rng } from './helpers';

function naiveDft(re: ArrayLike<number>, im: ArrayLike<number>, inverse = false) {
  const n = re.length;
  const or = new Float64Array(n);
  const oi = new Float64Array(n);
  const sg = inverse ? 1 : -1;
  for (let k = 0; k < n; k++) {
    let sr = 0;
    let si = 0;
    for (let j = 0; j < n; j++) {
      const a = (sg * 2 * Math.PI * ((j * k) % n)) / n;
      const c = Math.cos(a);
      const s = Math.sin(a);
      sr += re[j]! * c - im[j]! * s;
      si += re[j]! * s + im[j]! * c;
    }
    or[k] = sr;
    oi[k] = si;
  }
  return { re: or, im: oi };
}

function maxDiff(a: ArrayLike<number>, b: ArrayLike<number>) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

describe('fast sizes', () => {
  it('recognises 5-smooth numbers and finds the next one', () => {
    expect([1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 1000].every(isFastSize)).toBe(true);
    expect([7, 11, 13, 14, 1021].some(isFastSize)).toBe(false);
    expect(nextFastSize(7)).toBe(8);
    expect(nextFastSize(1021)).toBe(1024);
    expect(nextFastSize(1259)).toBe(1280);
  });
});

describe('ComplexFFT', () => {
  // power of two, each radix, mixed radices, and lengths that need Bluestein
  const lengths = [1, 2, 3, 4, 5, 8, 12, 15, 30, 64, 75, 96, 7, 13, 61, 100, 158];
  for (const n of lengths) {
    it(`matches a naive DFT for n=${n} (forward and inverse)`, () => {
      const r = rng(n);
      const re = Float64Array.from({ length: n }, r);
      const im = Float64Array.from({ length: n }, r);
      for (const inverse of [false, true]) {
        const want = naiveDft(re, im, inverse);
        const gr = re.slice();
        const gi = im.slice();
        new ComplexFFT(n).transform(gr, gi, inverse);
        expect(maxDiff(gr, want.re)).toBeLessThan(1e-9 * n);
        expect(maxDiff(gi, want.im)).toBeLessThan(1e-9 * n);
      }
    });
  }

  it('batched transform equals per-column transforms', () => {
    const n = 60;
    const B = 7;
    const r = rng(3);
    const re = Float64Array.from({ length: n * B }, r);
    const im = Float64Array.from({ length: n * B }, r);
    const plan = new ComplexFFT(n);
    const sr = new Float64Array(n * B);
    const si = new Float64Array(n * B);
    const br = re.slice();
    const bi = im.slice();
    const inScratch = plan.transformBatch(br, bi, B, sr, si);
    const outR = inScratch ? sr : br;
    const outI = inScratch ? si : bi;
    for (let b = 0; b < B; b++) {
      const cr = Float64Array.from({ length: n }, (_, j) => re[j * B + b]!);
      const ci = Float64Array.from({ length: n }, (_, j) => im[j * B + b]!);
      const want = naiveDft(cr, ci);
      for (let j = 0; j < n; j++) {
        expect(outR[j * B + b]).toBeCloseTo(want.re[j]!, 9);
        expect(outI[j * B + b]).toBeCloseTo(want.im[j]!, 9);
      }
    }
  });
});

describe('RealFFT2D', () => {
  const shapes: [number, number][] = [
    [8, 8],
    [9, 10],
    [6, 15],
    [5, 7],
    [1, 12],
    [12, 1],
    [30, 45],
    [13, 22],
  ];
  for (const [h, w] of shapes) {
    it(`matches the full complex 2D DFT on the half plane for ${h}x${w}`, () => {
      const r = rng(h * 100 + w);
      const src = Float32Array.from({ length: h * w }, r);
      const plan = new RealFFT2D(h, w);
      const { re, im } = plan.spectrum();
      plan.forward(src, re, im);

      const fr = Float64Array.from(src);
      const fi = new Float64Array(h * w);
      fft2(fr, fi, h, w);
      let err = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < plan.wc; x++) {
          err = Math.max(err, Math.abs(re[y * plan.wc + x]! - fr[y * w + x]!), Math.abs(im[y * plan.wc + x]! - fi[y * w + x]!));
        }
      }
      // Float32 storage: relative error ~1e-7 of the spectrum magnitude (~h*w/2 at DC)
      expect(err).toBeLessThan(1e-5 * h * w);
    });

    it(`round-trips forward then inverse for ${h}x${w}`, () => {
      const r = rng(h + w);
      const src = Float32Array.from({ length: h * w }, r);
      const plan = new RealFFT2D(h, w);
      const { re, im } = plan.spectrum();
      plan.forward(src, re, im);
      const out = new Float32Array(h * w);
      plan.inverse(re, im, out);
      expect(maxDiff(out, src)).toBeLessThan(1e-5);
    });
  }

  it('fft2 inverse undoes the forward transform', () => {
    const h = 11;
    const w = 14;
    const r = rng(5);
    const re = Float64Array.from({ length: h * w }, r);
    const im = Float64Array.from({ length: h * w }, r);
    const gr = re.slice();
    const gi = im.slice();
    fft2(gr, gi, h, w);
    fft2(gr, gi, h, w, true);
    for (let i = 0; i < h * w; i++) {
      expect(gr[i]! / (h * w)).toBeCloseTo(re[i]!, 10);
      expect(gi[i]! / (h * w)).toBeCloseTo(im[i]!, 10);
    }
  });
});
