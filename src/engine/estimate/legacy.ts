/**
 * The original blur estimator: a straight port of estimate() in reference/python/deblur.py.
 * No longer used by the app (see index.ts); kept as the baseline the detection tests in
 * tests/engine/detection compare against, and still checked against the Python output.
 *
 * Motion: gradient energy is minimal along the motion direction, and the directional gradient
 * autocorrelation has a negative peak at the blur length. Gaussian: fit the radial power
 * spectrum fall-off.
 */
import { RealFFT2D, fft2, nextFastSize } from '../fft';
import { cropImage, resizeLanczos } from '../imageops';
import { clampRect, roundHalfEven, throwIfAborted } from '../util';
import type { Estimate, EstimateOptions, RgbaImage } from '../types';

const MAX_SIDE = 2000;

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const clip01 = (v: number) => Math.min(1, Math.max(0, v));

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Pillow convert('L'): ITU-R 601-2 luma in 16-bit fixed point. */
function luma(img: RgbaImage): Float64Array {
  const n = img.width * img.height;
  const out = new Float64Array(n);
  const d = img.data;
  for (let i = 0; i < n; i++) {
    out[i] = ((d[i * 4]! * 19595 + d[i * 4 + 1]! * 38470 + d[i * 4 + 2]! * 7471 + 0x8000) >> 16) / 255;
  }
  return out;
}

/** Linear autocorrelation of an m x m array (mean removed), normalised to 1 at zero lag. */
function autocorrelation(D: Float64Array, m: number): { ac: Float32Array; N: number } {
  let mean = 0;
  for (let i = 0; i < D.length; i++) mean += D[i]!;
  mean /= D.length;
  // Any size >= 2m - 1 gives the linear autocorrelation, which is what the reference's
  // size-2m circular one equals on its whole index range.
  const N = nextFastSize(2 * m);
  const plan = new RealFFT2D(N, N);
  const src = new Float32Array(N * N);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) src[y * N + x] = D[y * m + x]! - mean;
  const { re, im } = plan.spectrum();
  plan.forward(src, re, im);
  for (let i = 0; i < re.length; i++) {
    re[i] = re[i]! * re[i]! + im[i]! * im[i]!;
    im[i] = 0;
  }
  plan.inverse(re, im, src);
  const z = src[0]!;
  for (let i = 0; i < src.length; i++) src[i]! /= z;
  return { ac: src, N };
}

/**
 * _autocorr_at: samples the autocorrelation at lags along (ux, uy) with bilinear interpolation
 * (scipy map_coordinates order=1). Coordinates are in the reference's fftshifted 2m x 2m frame,
 * where index i is lag i - m; points outside it read 0.
 */
function autocorrAt(D: Float64Array, m: number, ux: number, uy: number, lags: number[]): number[] {
  const { ac, N } = autocorrelation(D, m);
  const at = (iy: number, ix: number) => {
    const ly = iy - m;
    const lx = ix - m;
    if (ly < -m || ly >= m || lx < -m || lx >= m) return 0;
    return ac[(((ly % N) + N) % N) * N + (((lx % N) + N) % N)]!;
  };
  return lags.map((l) => {
    const y = m + l * uy;
    const x = m + l * ux;
    if (y < 0 || x < 0 || y > 2 * m - 1 || x > 2 * m - 1) return 0;
    const y0 = Math.floor(y);
    const x0 = Math.floor(x);
    const fy = y - y0;
    const fx = x - x0;
    return (
      (1 - fy) * ((1 - fx) * at(y0, x0) + fx * at(y0, x0 + 1)) + fy * ((1 - fx) * at(y0 + 1, x0) + fx * at(y0 + 1, x0 + 1))
    );
  });
}

export function estimateBlurLegacy(image: RgbaImage, options: EstimateOptions = {}): Estimate {
  throwIfAborted(options.signal);
  let img = options.region ? cropImage(image, clampRect(options.region, image.width, image.height)) : image;
  let f = 1;
  if (Math.max(img.width, img.height) > MAX_SIDE) {
    f = MAX_SIDE / Math.max(img.width, img.height);
    img = resizeLanczos(img, roundHalfEven(img.width * f), roundHalfEven(img.height * f));
  }
  const a = luma(img);
  const { width: w, height: h } = img;
  const c = Math.min(h, w, 512);
  const oy = (h - c) >> 1;
  const ox = (w - c) >> 1;
  const g = new Float64Array(c * c);
  for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) g[y * c + x] = a[(oy + y) * w + ox + x]!;

  // gradients on the (c-1) x (c-1) grid and the structure tensor
  const n1 = c - 1;
  const gx = new Float64Array(n1 * n1);
  const gy = new Float64Array(n1 * n1);
  let txx = 0;
  let txy = 0;
  let tyy = 0;
  for (let y = 0; y < n1; y++) {
    for (let x = 0; x < n1; x++) {
      const vx = g[y * c + x + 1]! - g[y * c + x]!;
      const vy = g[(y + 1) * c + x]! - g[y * c + x]!;
      gx[y * n1 + x] = vx;
      gy[y * n1 + x] = vy;
      txx += vx * vx;
      txy += vx * vy;
      tyy += vy * vy;
    }
  }
  const cnt = n1 * n1;
  txx /= cnt;
  txy /= cnt;
  tyy /= cnt;
  // eigen-decomposition of [[txx, txy], [txy, tyy]] (ascending, like numpy.linalg.eigh)
  const mid = (txx + tyy) / 2;
  const rad = Math.hypot((txx - tyy) / 2, txy);
  const w0 = mid - rad;
  const w1 = mid + rad;
  const ratio = w1 / Math.max(w0, 1e-12);
  let vx: number;
  let vy: number;
  if (txy === 0) [vx, vy] = txx <= tyy ? [1, 0] : [0, 1];
  else if (Math.abs(w0 - tyy) >= Math.abs(w0 - txx)) [vx, vy] = [w0 - tyy, txy];
  else [vx, vy] = [txy, w0 - txx];
  let ang = (Math.atan2(-vy, vx) * 180) / Math.PI;
  ang = ((((ang + 90) % 180) + 180) % 180) - 90;

  // --- gaussian candidate from the radial power spectrum
  let mean = 0;
  for (let i = 0; i < g.length; i++) mean += g[i]!;
  mean /= g.length;
  const han = new Float64Array(c);
  for (let i = 0; i < c; i++) han[i] = c === 1 ? 1 : 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (c - 1));
  const pr = new Float64Array(c * c);
  const pi = new Float64Array(c * c);
  for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) pr[y * c + x] = (g[y * c + x]! - mean) * han[y]! * han[x]!;
  fft2(pr, pi, c, c);
  const half = c >> 1;
  const nb = Math.max(1, half);
  const sums = new Float64Array(nb);
  const counts = new Float64Array(nb);
  for (let u = 0; u < c; u++) {
    for (let v = 0; v < c; v++) {
      // position after fftshift, measured from the centre bin
      const yy = ((u + half) % c) - half;
      const xx = ((v + half) % c) - half;
      // (hypot / c) * c as the reference computes it, so exact integers truncate the same way
      const bin = Math.min(Math.trunc((Math.hypot(yy, xx) / c) * c), half - 1);
      const p = pr[u * c + v]! ** 2 + pi[u * c + v]! ** 2;
      sums[Math.max(0, bin)]! += p;
      counts[Math.max(0, bin)]! += 1;
    }
  }
  const radial = Array.from(sums, (s, i) => s / Math.max(counts[i]!, 1));
  const floor = median(radial.slice(Math.trunc(radial.length * 0.85))) + 1e-12;
  const xs: number[] = [];
  const ys: number[] = [];
  radial.forEach((r, i) => {
    const fq = i / c;
    if (fq > 0.02 && fq < 0.35 && r > floor * 8) {
      xs.push(fq * fq);
      ys.push(Math.log(r) + 2 * Math.log(fq));
    }
  });
  let sigma = 0;
  if (xs.length >= 6) {
    const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
    const my = ys.reduce((s, v) => s + v, 0) / ys.length;
    let sxy = 0;
    let sxx = 0;
    for (let i = 0; i < xs.length; i++) {
      sxy += (xs[i]! - mx) * (ys[i]! - my);
      sxx += (xs[i]! - mx) ** 2;
    }
    const b = sxy / sxx;
    sigma = b < 0 ? Math.sqrt(-b / (4 * Math.PI ** 2) / 2) : 0;
  }

  if (ratio < 1.35) {
    const conf = clip01(sigma / 2) * 0.7;
    return { kind: 'gaussian', size: round1(Math.max(sigma, 0.8) / f), angle: 0, confidence: round2(conf) };
  }

  throwIfAborted(options.signal);
  const th = (ang * Math.PI) / 180;
  const ux = Math.cos(th);
  const uy = -Math.sin(th);
  const vx2 = -uy;
  const vy2 = ux;
  const m = c - 2;
  const Du = new Float64Array(m * m);
  const Dv = new Float64Array(m * m);
  for (let y = 0; y < m; y++) {
    for (let x = 0; x < m; x++) {
      const a1 = gx[y * n1 + x]!;
      const b1 = gy[y * n1 + x]!;
      Du[y * m + x] = a1 * ux + b1 * uy;
      Dv[y * m + x] = a1 * vx2 + b1 * vy2;
    }
  }
  const lags = Array.from({ length: 118 }, (_, i) => i + 2);
  const au = autocorrAt(Du, m, ux, uy, lags);
  const av = autocorrAt(Dv, m, vx2, vy2, lags);
  let k = 0;
  for (let i = 1; i < lags.length; i++) if (au[i]! - av[i]! < au[k]! - av[k]!) k = i;
  const dk = au[k]! - av[k]!;
  const conf = clip01(-dk * 6) * Math.sqrt(clip01((ratio - 1) / 2));
  return { kind: 'motion', size: round1(lags[k]! / f), angle: round1(ang), confidence: round2(conf) };
}
