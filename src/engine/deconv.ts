/**
 * Deconvolution solvers on one padded float channel, ported from reference/python/deblur.py
 * (_pad_fast, _otf, _wiener, _rl, _tikhonov). All arrays are row-major Float32.
 */
import { RealFFT2D, nextFastSize } from './fft';
import type { Psf } from './psf';

/** Called between units of work; may throw (abort) or await (yield to the event loop). */
export type Tick = () => void | Promise<void>;

export interface PaddedLayout {
  /** Padded (FFT-friendly) size. */
  H: number;
  W: number;
  /** Offset of the original image inside the padded one. */
  top: number;
  left: number;
}

/** _pad_fast: pad by `pad` on every side, rounded up to 5-smooth sizes, image centred. */
export function padLayout(h: number, w: number, pad: number): PaddedLayout {
  const H = nextFastSize(h + 2 * pad);
  const W = nextFastSize(w + 2 * pad);
  return { H, W, top: (H - h) >> 1, left: (W - w) >> 1 };
}

/** numpy 'symmetric' index mapping (edge sample repeated), valid for any overhang. */
function reflect(i: number, n: number): number {
  const period = 2 * n;
  let m = i % period;
  if (m < 0) m += period;
  return m < n ? m : period - 1 - m;
}

/** Symmetric-pads src (h x w) into dst (layout.H x layout.W). */
export function padSymmetric(src: ArrayLike<number>, h: number, w: number, L: PaddedLayout, dst: Float32Array): void {
  const { H, W, top, left } = L;
  const cols = new Int32Array(W);
  for (let x = 0; x < W; x++) cols[x] = reflect(x - left, w);
  for (let y = 0; y < H; y++) {
    const sy = reflect(y - top, h) * w;
    const o = y * W;
    for (let x = 0; x < W; x++) dst[o + x] = src[sy + cols[x]!]!;
  }
}

/** _otf: PSF zero-padded to H x W, circularly shifted so its centre is at (0, 0), then rfft2. */
export function otf(psf: Psf, plan: RealFFT2D): { re: Float32Array; im: Float32Array } {
  const { h: H, w: W } = plan;
  const buf = new Float32Array(H * W);
  const c = psf.size >> 1;
  for (let y = 0; y < psf.size; y++) {
    const ty = (((y - c) % H) + H) % H;
    for (let x = 0; x < psf.size; x++) {
      const tx = (((x - c) % W) + W) % W;
      buf[ty * W + tx]! += psf.data[y * psf.size + x]!;
    }
  }
  const spec = plan.spectrum();
  plan.forward(buf, spec.re, spec.im);
  return spec;
}

/**
 * A frequency-domain filter for one padded size: holds the FFT plan, the OTF and scratch so
 * every channel reuses the same buffers.
 */
export class Deconvolver {
  readonly plan: RealFFT2D;
  readonly Hr: Float32Array;
  readonly Hi: Float32Array;
  private readonly sr: Float32Array;
  private readonly si: Float32Array;

  constructor(psf: Psf, H: number, W: number, plan?: RealFFT2D) {
    this.plan = plan && plan.h === H && plan.w === W ? plan : new RealFFT2D(H, W);
    const o = otf(psf, this.plan);
    this.Hr = o.re;
    this.Hi = o.im;
    this.sr = new Float32Array(this.plan.size);
    this.si = new Float32Array(this.plan.size);
  }

  /** out = irfft(rfft(ch) * (fr + i fi)), or with the conjugate filter when `conj`. */
  private filter(ch: Float32Array, fr: Float32Array, fi: Float32Array, out: Float32Array, conj = false): void {
    const { sr, si } = this;
    this.plan.forward(ch, sr, si);
    const sg = conj ? -1 : 1;
    for (let i = 0; i < sr.length; i++) {
      const a = sr[i]!, b = si[i]!, c = fr[i]!, d = sg * fi[i]!;
      sr[i] = a * c - b * d;
      si[i] = a * d + b * c;
    }
    this.plan.inverse(sr, si, out);
  }

  /** Builds conj(H) / (|H|^2 + k + lam |L|^2 + eps), the Wiener / Tikhonov gain. */
  gain(k: number, lam = 0, eps = 0): { re: Float32Array; im: Float32Array } {
    const { Hr, Hi } = this;
    const { h: H, w: W, wc } = this.plan;
    const re = new Float32Array(Hr.length);
    const im = new Float32Array(Hr.length);
    // |L|^2 for the 5-point Laplacian [[0,-1,0],[-1,4,-1],[0,-1,0]] is analytic:
    // L(ky, kx) = 4 - 2 cos(2 pi ky / H) - 2 cos(2 pi kx / W) (real, as the stencil is symmetric).
    const cx = new Float64Array(wc);
    for (let x = 0; x < wc; x++) cx[x] = 2 * Math.cos((2 * Math.PI * x) / W);
    for (let y = 0; y < H; y++) {
      const cy = 4 - 2 * Math.cos((2 * Math.PI * y) / H);
      for (let x = 0; x < wc; x++) {
        const i = y * wc + x;
        const hr = Hr[i]!, hi = Hi[i]!;
        let den = hr * hr + hi * hi + k + eps;
        if (lam !== 0) {
          const l = cy - cx[x]!;
          den += lam * l * l;
        }
        re[i] = hr / den;
        im[i] = -hi / den;
      }
    }
    return { re, im };
  }

  /** _wiener / _tikhonov with a gain from `gain()`. */
  apply(ch: Float32Array, g: { re: Float32Array; im: Float32Array }, out: Float32Array): void {
    this.filter(ch, g.re, g.im, out);
  }

  /** _rl: Richardson-Lucy, `iters` iterations from a flat 0.5 start, clipped to [0, 1.5]. */
  /**
   * `tick` runs after each iteration (progress), `poll` halfway through one (abort checks only),
   * so cancelling a large image waits for at most half an iteration.
   */
  async richardsonLucy(ch: Float32Array, iters: number, out: Float32Array, tick?: Tick, poll?: Tick): Promise<void> {
    const { Hr, Hi } = this;
    const n = ch.length;
    const est = out;
    est.fill(0.5);
    const tmp = new Float32Array(n);
    const eps = 1e-6;
    for (let it = 0; it < iters; it++) {
      this.filter(est, Hr, Hi, tmp);
      if (poll) await poll();
      for (let i = 0; i < n; i++) {
        const c = tmp[i]!;
        tmp[i] = ch[i]! / (c > eps ? c : eps);
      }
      this.filter(tmp, Hr, Hi, tmp, true);
      for (let i = 0; i < n; i++) {
        const v = est[i]! * tmp[i]!;
        est[i] = v < 0 ? 0 : v > 1.5 ? 1.5 : v;
      }
      if (tick) await tick();
    }
  }
}
