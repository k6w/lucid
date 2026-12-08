/**
 * Welch-averaged power spectrum of a greyscale patch, plus the summaries the estimators share:
 * the noise floor, the radial profile and the band where the image still carries signal.
 */
import { RealFFT2D } from '../fft';

export interface Spectrum {
  /** Tile side; frequencies are in units of 1/T cycles per pixel. */
  T: number;
  /** Columns of the half plane (T/2 + 1). */
  wc: number;
  /** Mean power, T x wc half plane (rfft2 layout). */
  P: Float64Array;
  /** log(P). */
  logP: Float64Array;
  /** Signed row frequency of each spectrum row. */
  ky: Int32Array;
  /** Noise floor: median power (and log power) at radius > 0.45 T. */
  noise: number;
  logNoise: number;
  /** Mean log power per integer radius 0..T/2. */
  radialLog: Float64Array;
  /** First radius >= 3 where the radial log power is within 1.5 (about 4.5x) of the floor. */
  rmax: number;
}

function medianOf(v: number[]): number {
  if (!v.length) return 0;
  const s = v.sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Tiles of side T at a step of T/4 over the c x c patch g, mean removed, Hann-windowed. */
export function welchSpectrum(g: Float64Array, c: number, T: number): Spectrum {
  const plan = new RealFFT2D(T, T);
  const { re, im } = plan.spectrum();
  const wc = plan.wc;
  const P = new Float64Array(T * wc);
  const han = new Float64Array(T);
  for (let i = 0; i < T; i++) han[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (T - 1));
  const step = Math.max(1, T >> 2);
  const starts: number[] = [];
  for (let s = 0; s + T <= c; s += step) starts.push(s);
  if (starts[starts.length - 1] !== c - T) starts.push(c - T);
  const tile = new Float32Array(T * T);
  let tiles = 0;
  for (const oy of starts) {
    for (const ox of starts) {
      let mean = 0;
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) mean += g[(oy + y) * c + ox + x]!;
      mean /= T * T;
      for (let y = 0; y < T; y++) {
        const hy = han[y]!;
        for (let x = 0; x < T; x++) tile[y * T + x] = (g[(oy + y) * c + ox + x]! - mean) * hy * han[x]!;
      }
      plan.forward(tile, re, im);
      for (let i = 0; i < P.length; i++) P[i]! += re[i]! * re[i]! + im[i]! * im[i]!;
      tiles++;
    }
  }
  const logP = new Float64Array(P.length);
  for (let i = 0; i < P.length; i++) {
    P[i]! /= tiles;
    logP[i] = Math.log(P[i]! + 1e-20);
  }
  const ky = new Int32Array(T);
  for (let y = 0; y < T; y++) ky[y] = y < T / 2 ? y : y - T;

  const half = T >> 1;
  const hi: number[] = [];
  const hiLog: number[] = [];
  const sums = new Float64Array(half + 1);
  const counts = new Float64Array(half + 1);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < wc; x++) {
      const r = Math.hypot(ky[y]!, x);
      const i = y * wc + x;
      if (r > 0.45 * T) {
        hi.push(P[i]!);
        hiLog.push(logP[i]!);
      }
      const b = Math.round(r);
      if (b <= half) {
        sums[b]! += logP[i]!;
        counts[b]! += 1;
      }
    }
  }
  const radialLog = sums.map((s, i) => s / Math.max(counts[i]!, 1));
  const noise = medianOf(hi);
  const logNoise = medianOf(hiLog);
  let rmax = half;
  for (let r = 3; r < half; r++) {
    if (radialLog[r]! <= logNoise + 1.5) {
      rmax = r;
      break;
    }
  }
  return { T, wc, P, logP, ky, noise, logNoise, radialLog, rmax };
}

/**
 * How unevenly the above-noise energy is spread over orientations: the ratio of the strongest to
 * the weakest 16-degree sector of max(log P - log floor, 0). Motion blur wipes out one direction
 * and leaves the perpendicular one intact; a gaussian blur shrinks every direction alike.
 */
export function sectorRatio(s: Spectrum): number {
  const { T, wc, logP, ky, logNoise } = s;
  const sum = new Float64Array(180);
  const cnt = new Float64Array(180);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < wc; x++) {
      const r = Math.hypot(ky[y]!, x);
      if (r < 2 || r >= T / 2) continue;
      // orientation of the frequency vector, 0..180
      let phi = (Math.atan2(ky[y]!, x) * 180) / Math.PI;
      if (phi < 0) phi += 180;
      const b = Math.min(179, Math.floor(phi));
      sum[b]! += Math.max(logP[y * wc + x]! - logNoise, 0);
      cnt[b]! += 1;
    }
  }
  let lo = Infinity;
  let hi = 0;
  for (let p = 0; p < 180; p += 4) {
    let s1 = 0;
    let n1 = 0;
    for (let d = -7; d <= 7; d++) {
      const b = (p + d + 180) % 180;
      s1 += sum[b]!;
      n1 += cnt[b]!;
    }
    const m = s1 / Math.max(n1, 1);
    lo = Math.min(lo, m);
    hi = Math.max(hi, m);
  }
  return hi / Math.max(lo, 1e-3);
}

/**
 * Gaussian sigma from the radial fall-off: log(P(f) - floor) ~ c - alpha log f - 4 pi^2 sigma^2 f^2
 * with alpha fixed at 2.3 (natural images fall off roughly as 1/f^2 to 1/f^2.4 in power).
 * Subtracting the noise floor first matters: without it the fit flattens and sigma reads low.
 */
export function fitGaussianSigma(s: Spectrum): { sigma: number; points: number } {
  const { T, wc, P, ky, noise } = s;
  const half = T >> 1;
  const sums = new Float64Array(half);
  const counts = new Float64Array(half);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < wc; x++) {
      const b = Math.round(Math.hypot(ky[y]!, x));
      if (b < half) {
        sums[b]! += P[y * wc + x]!;
        counts[b]! += 1;
      }
    }
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (let r = 2; r < half; r++) {
    const p = sums[r]! / Math.max(counts[r]!, 1);
    if (p <= noise * 4) continue;
    const f = r / T;
    xs.push(f * f);
    ys.push(Math.log(p - noise) + 2.3 * Math.log(f));
  }
  if (xs.length < 3) {
    // Almost nothing above the floor: a heavy blur. The last frequency with signal still bounds
    // sigma: exp(-4 pi^2 sigma^2 f^2) has fallen by about e^-3 there.
    const f = Math.max(2, s.rmax) / T;
    return { sigma: Math.sqrt(3 / (4 * Math.PI ** 2 * f * f)), points: xs.length };
  }
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
  }
  const b = sxx > 0 ? sxy / sxx : 0;
  return { sigma: Math.sqrt(Math.max(-b, 0) / (4 * Math.PI ** 2)), points: n };
}
