/**
 * Motion blur direction and length.
 *
 * A box blur of length L along u multiplies the spectrum by sinc^2(L f.u): dark stripes
 * perpendicular to u at f.u = k / L. We take the log spectrum, subtract its mean on every ring
 * (which removes the scene's 1/f fall-off, any isotropic blur and most exposure effects) and
 * correlate what is left with the same ring-centred log sinc^2 template for each candidate
 * (angle, length). The template depends on f only through f.u, so for each angle the residual is
 * projected once onto the u axis and every length is then a short dot product.
 *
 * Long blurs put the stripes closer than the tile's frequency resolution, so the length is then
 * refined in the spatial domain: the second directional derivative of a box-blurred image is the
 * scene's derivative minus a copy shifted by L, so its autocorrelation along u has a sharp
 * negative peak at lag L (the first derivative, as the reference used, has a broad one that
 * biases short lengths long).
 */
import { RealFFT2D, nextFastSize } from '../fft';
import type { Spectrum } from './spectrum';

const EPS = 0.02;
/** Projection bins per frequency unit (1/T). */
const BINS = 4;

export interface MotionFit {
  /** Normalised correlation of the residual spectrum with the best template, -1..1. */
  score: number;
  angle: number;
  /** Length from the spectrum, before spatial refinement. */
  length: number;
}

const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

class TemplateSearch {
  private readonly n: number;
  private readonly kx: Float64Array;
  private readonly ky: Float64Array;
  private readonly ring: Int32Array;
  private readonly rings: number;
  private readonly R: Float64Array;
  private readonly normR: number;
  private readonly nb: number;
  private readonly off: number;
  private readonly proj: Float64Array;
  private readonly normCache = new Map<number, number>();

  constructor(private readonly s: Spectrum) {
    const { T, wc, logP, ky } = s;
    const kxs: number[] = [];
    const kys: number[] = [];
    const rs: number[] = [];
    const vals: number[] = [];
    for (let y = 0; y < T; y++) {
      for (let x = 0; x < wc; x++) {
        const r = Math.round(Math.hypot(ky[y]!, x));
        if (r < 3 || r >= s.rmax) continue;
        kxs.push(x);
        kys.push(ky[y]!);
        rs.push(r);
        vals.push(logP[y * wc + x]!);
      }
    }
    this.n = vals.length;
    this.kx = Float64Array.from(kxs);
    this.ky = Float64Array.from(kys);
    this.ring = Int32Array.from(rs);
    this.rings = s.rmax + 1;
    this.R = this.ringCentre(Float64Array.from(vals));
    let nr = 0;
    for (const v of this.R) nr += v * v;
    this.normR = Math.sqrt(nr);
    this.off = s.rmax * BINS + 2;
    this.nb = 2 * this.off + 1;
    this.proj = new Float64Array(this.nb);
  }

  get points(): number {
    return this.n;
  }

  /** Subtracts each ring's mean (in place) and returns the array. */
  private ringCentre(v: Float64Array): Float64Array {
    const sum = new Float64Array(this.rings);
    const cnt = new Float64Array(this.rings);
    for (let i = 0; i < this.n; i++) {
      sum[this.ring[i]!]! += v[i]!;
      cnt[this.ring[i]!]! += 1;
    }
    for (let i = 0; i < this.n; i++) v[i]! -= sum[this.ring[i]!]! / cnt[this.ring[i]!]!;
    return v;
  }

  /** Norm of the ring-centred template; nearly independent of the angle, so taken at 0 and 90 deg. */
  private templateNorm(L: number): number {
    const key = Math.round(L * 1000);
    const hit = this.normCache.get(key);
    if (hit !== undefined) return hit;
    const { T } = this.s;
    let total = 0;
    // on the axes the frequency component is an integer, so the template has few distinct values
    const half = T >> 1;
    const lut = new Float64Array(2 * half + 1);
    for (let k = -half; k <= half; k++) lut[k + half] = Math.log(sinc((L * k) / T) ** 2 + EPS);
    const m = new Float64Array(this.n);
    for (const axis of [this.kx, this.ky]) {
      for (let i = 0; i < this.n; i++) m[i] = lut[axis[i]! + half]!;
      this.ringCentre(m);
      let s2 = 0;
      for (const v of m) s2 += v * v;
      total += Math.sqrt(s2);
    }
    const norm = total / 2;
    this.normCache.set(key, norm);
    return norm;
  }

  /** Projects the residual onto the u axis of `angle` (degrees, counter-clockwise, y down). */
  private project(angle: number): void {
    const t = (angle * Math.PI) / 180;
    const c = Math.cos(t) * BINS;
    const sn = Math.sin(t) * BINS;
    const { proj, off } = this;
    proj.fill(0);
    for (let i = 0; i < this.n; i++) {
      const p = this.kx[i]! * c - this.ky[i]! * sn + off;
      const p0 = Math.floor(p);
      const w = p - p0;
      proj[p0]! += this.R[i]! * (1 - w);
      proj[p0 + 1]! += this.R[i]! * w;
    }
  }

  /** log sinc^2 template sampled on the projection bins, divided by its norm. */
  private template(L: number): Float64Array {
    const { off, nb } = this;
    const k = L / (this.s.T * BINS);
    const t = new Float64Array(nb);
    const scale = 1 / (this.normR * this.templateNorm(L) + 1e-12);
    for (let p = 0; p < nb; p++) t[p] = Math.log(sinc((p - off) * k) ** 2 + EPS) * scale;
    return t;
  }

  private scoreProjected(t: Float64Array): number {
    const { proj, nb } = this;
    let acc = 0;
    for (let p = 0; p < nb; p++) acc += proj[p]! * t[p]!;
    return acc;
  }

  search(): MotionFit {
    const { T } = this.s;
    if (this.n < 20 || this.normR === 0) return { score: 0, angle: 0, length: 0 };
    const lmin = 4;
    const lmax = Math.max(lmin + 1, 0.45 * T);
    const coarse: number[] = [];
    for (let i = 0; i < 48; i++) coarse.push(lmin * (lmax / lmin) ** (i / 47));
    let best: MotionFit = { score: -Infinity, angle: 0, length: lmin };
    const tables = coarse.map((L) => this.template(L));
    for (let a = -90; a < 90; a += 1.5) {
      this.project(a);
      for (let i = 0; i < coarse.length; i++) {
        const L = coarse[i]!;
        const sc = this.scoreProjected(tables[i]!);
        if (sc > best.score) best = { score: sc, angle: a, length: L };
      }
    }
    // refine angle and length around the coarse optimum
    const a0 = best.angle;
    const l0 = best.length;
    const fine: number[] = [];
    const lstep = Math.max(0.25, l0 * 0.005);
    for (let L = Math.max(lmin, l0 * 0.9); L <= Math.min(lmax, l0 * 1.1); L += lstep) fine.push(L);
    const fineTables = fine.map((L) => this.template(L));
    for (let a = a0 - 1.5; a <= a0 + 1.5 + 1e-9; a += 0.25) {
      this.project(a);
      for (let i = 0; i < fine.length; i++) {
        const L = fine[i]!;
        const sc = this.scoreProjected(fineTables[i]!);
        if (sc > best.score) best = { score: sc, angle: a, length: L };
      }
    }
    let ang = ((((best.angle + 90) % 180) + 180) % 180) - 90;
    if (Math.abs(ang + 90) < 1e-9) ang = -90;
    return { score: best.score, angle: ang, length: best.length };
  }
}

export function searchMotion(s: Spectrum): MotionFit {
  return new TemplateSearch(s).search();
}

/**
 * Length along `angle` from the autocorrelation of the second directional derivative of the
 * c x c patch g: the most negative value over lags in [lo, hi]. Returns the lag and the depth
 * (autocorrelation normalised to 1 at lag 0, so depth is negative for a real peak).
 */
export function refineLength(
  g: Float64Array,
  c: number,
  angle: number,
  lo: number,
  hi: number,
  refineAngle = true,
): { length: number; angle: number; depth: number } {
  const t = (angle * Math.PI) / 180;
  const ux = Math.cos(t);
  const uy = -Math.sin(t);
  const dir = (src: Float64Array): Float64Array => {
    const out = new Float64Array(c * c);
    for (let y = 1; y < c - 1; y++) {
      for (let x = 1; x < c - 1; x++) {
        const i = y * c + x;
        out[i] = ((src[i + 1]! - src[i - 1]!) * ux + (src[i + c]! - src[i - c]!) * uy) / 2;
      }
    }
    return out;
  };
  const d2 = dir(dir(g));
  // drop the 2 px border the differences leave undefined
  const m = c - 4;
  let mean = 0;
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) mean += d2[(y + 2) * c + x + 2]!;
  mean /= m * m;
  const N = nextFastSize(2 * m);
  const plan = new RealFFT2D(N, N);
  const buf = new Float32Array(N * N);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) buf[y * N + x] = d2[(y + 2) * c + x + 2]! - mean;
  const { re, im } = plan.spectrum();
  plan.forward(buf, re, im);
  for (let i = 0; i < re.length; i++) {
    re[i] = re[i]! * re[i]! + im[i]! * im[i]!;
    im[i] = 0;
  }
  plan.inverse(re, im, buf);
  const z = buf[0]! || 1;
  const at = (ly: number, lx: number) => buf[(((ly % N) + N) % N) * N + (((lx % N) + N) % N)]! / z;
  const bilinear = (y: number, x: number) => {
    const y0 = Math.floor(y);
    const x0 = Math.floor(x);
    const fy = y - y0;
    const fx = x - x0;
    return (1 - fy) * ((1 - fx) * at(y0, x0) + fx * at(y0, x0 + 1)) + fy * ((1 - fx) * at(y0 + 1, x0) + fx * at(y0 + 1, x0 + 1));
  };
  // Averaging across the motion direction (equivalent to smoothing the image along v, which the
  // blur does not touch) steadies the dip on noisy images.
  const PERP = [-3, -2, -1, 0, 1, 2, 3];
  const PW = PERP.map((o) => Math.exp(-(o * o) / (2 * 1.5 * 1.5)));
  const PWS = PW.reduce((a, b) => a + b, 0);
  const sampleAt = (l: number, dx: number, dy: number) => {
    let acc = 0;
    for (let k = 0; k < PERP.length; k++) {
      const o = PERP[k]!;
      acc += PW[k]! * bilinear(l * dy + o * dx, l * dx - o * dy);
    }
    return acc / PWS;
  };
  const sample = (l: number) => sampleAt(l, ux, uy);
  let bestL = lo;
  let bestV = Infinity;
  for (let l = lo; l <= hi + 1e-9; l += 0.5) {
    const v = sample(l);
    if (v < bestV) {
      bestV = v;
      bestL = l;
    }
  }
  // parabolic interpolation around the minimum
  const vm = sample(bestL - 0.5);
  const vp = sample(bestL + 0.5);
  const den = vm - 2 * bestV + vp;
  const shift = den > 1e-12 ? Math.max(-0.5, Math.min(0.5, (0.5 * (vm - vp)) / den)) * 0.5 : 0;
  const length = bestL + shift;
  let best = { length, angle, depth: bestV };
  // The dip sits at the displacement L u, so searching around it in 2D also corrects the angle;
  // that matters for long blurs, where the spectral stripes are too fine to pin the angle.
  if (refineAngle && length >= 12) {
    const span = Math.min(6, (180 / Math.PI) * Math.atan(4 / length) * 2);
    for (let da = -span; da <= span + 1e-9; da += 0.25) {
      const ta = ((angle + da) * Math.PI) / 180;
      const dx = Math.cos(ta);
      const dy = -Math.sin(ta);
      for (let l = length - 2; l <= length + 2 + 1e-9; l += 0.25) {
        const v = sampleAt(l, dx, dy);
        if (v < best.depth) best = { length: l, angle: angle + da, depth: v };
      }
    }
  }
  return best;
}
