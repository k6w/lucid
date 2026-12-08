/**
 * FFTs on split real/imaginary typed arrays. No dependencies.
 *
 * - `ComplexFFT`: 1D complex transform of any length. 5-smooth lengths (2^a 3^b 5^c) use a
 *   mixed-radix (4, 2, 3, 5) Stockham autosort FFT; other lengths fall back to Bluestein.
 *   The same Stockham kernel runs "batched": B interleaved transforms laid out as [n][B]
 *   (the transform axis strided, the batch axis contiguous), which is how the 2D column pass
 *   works without transposes.
 * - `RealFFT2D`: real-input 2D FFT producing the half spectrum (h x (w/2+1)) like numpy's
 *   rfft2, and its inverse (irfft2). Rows are transformed two at a time packed as one complex
 *   row; columns use the batched kernel.
 *
 * Arithmetic is done in doubles; the 2D buffers are Float32 to halve memory traffic, which
 * matches the reference (scipy works in float32/complex64 there too).
 */

export type FloatArray = Float32Array | Float64Array;

/** True if n has no prime factors other than 2, 3 and 5. */
export function isFastSize(n: number): boolean {
  if (n < 1) return false;
  for (const p of [2, 3, 5]) while (n % p === 0) n /= p;
  return n === 1;
}

/** Smallest 5-smooth integer >= n (scipy.fft.next_fast_len(n, real=True)). */
export function nextFastSize(n: number): number {
  let m = Math.max(1, Math.ceil(n));
  while (!isFastSize(m)) m++;
  return m;
}

interface Stage {
  radix: number;
  /** Offset of this stage's twiddles in the tables; m*(radix-1) entries. */
  offset: number;
}

const C3 = Math.sqrt(3) / 2;
const C51 = Math.cos((2 * Math.PI) / 5);
const C52 = Math.cos((4 * Math.PI) / 5);
const S51 = Math.sin((2 * Math.PI) / 5);
const S52 = Math.sin((4 * Math.PI) / 5);

/**
 * One Stockham pass set. Transforms data [n][B] from (xr, xi) using (yr, yi) as the ping-pong
 * buffer. Returns true if the result ended up in y. `sg` is -1 for forward, +1 for inverse
 * (unnormalised).
 */
function stockham(
  n: number,
  B: number,
  stages: readonly Stage[],
  twc: Float64Array,
  tws: Float64Array,
  sg: number,
  xr: FloatArray,
  xi: FloatArray,
  yr: FloatArray,
  yi: FloatArray,
): boolean {
  let nc = n;
  let s = B;
  let inY = false;
  for (const { radix: r, offset } of stages) {
    const m = nc / r;
    const ar = inY ? yr : xr;
    const ai = inY ? yi : xi;
    const br = inY ? xr : yr;
    const bi = inY ? xi : yi;
    const sm = s * m;
    if (r === 4) {
      for (let p = 0; p < m; p++) {
        const t = offset + p * 3;
        const w1r = twc[t]!, w1i = sg * tws[t]!;
        const w2r = twc[t + 1]!, w2i = sg * tws[t + 1]!;
        const w3r = twc[t + 2]!, w3i = sg * tws[t + 2]!;
        const i0 = s * p;
        const o0 = s * 4 * p;
        for (let q = 0; q < s; q++) {
          const a = i0 + q;
          const a0r = ar[a]!, a0i = ai[a]!;
          const a1r = ar[a + sm]!, a1i = ai[a + sm]!;
          const a2r = ar[a + 2 * sm]!, a2i = ai[a + 2 * sm]!;
          const a3r = ar[a + 3 * sm]!, a3i = ai[a + 3 * sm]!;
          const t0r = a0r + a2r, t0i = a0i + a2i;
          const t1r = a0r - a2r, t1i = a0i - a2i;
          const t2r = a1r + a3r, t2i = a1i + a3i;
          // (a1 - a3) * (sg * i)
          const t3r = -sg * (a1i - a3i), t3i = sg * (a1r - a3r);
          const o = o0 + q;
          br[o] = t0r + t2r;
          bi[o] = t0i + t2i;
          let xr_ = t1r + t3r, xi_ = t1i + t3i;
          br[o + s] = xr_ * w1r - xi_ * w1i;
          bi[o + s] = xr_ * w1i + xi_ * w1r;
          xr_ = t0r - t2r;
          xi_ = t0i - t2i;
          br[o + 2 * s] = xr_ * w2r - xi_ * w2i;
          bi[o + 2 * s] = xr_ * w2i + xi_ * w2r;
          xr_ = t1r - t3r;
          xi_ = t1i - t3i;
          br[o + 3 * s] = xr_ * w3r - xi_ * w3i;
          bi[o + 3 * s] = xr_ * w3i + xi_ * w3r;
        }
      }
    } else if (r === 2) {
      for (let p = 0; p < m; p++) {
        const wr = twc[offset + p]!, wi = sg * tws[offset + p]!;
        const i0 = s * p;
        const o0 = s * 2 * p;
        for (let q = 0; q < s; q++) {
          const a = i0 + q;
          const a0r = ar[a]!, a0i = ai[a]!;
          const a1r = ar[a + sm]!, a1i = ai[a + sm]!;
          const o = o0 + q;
          br[o] = a0r + a1r;
          bi[o] = a0i + a1i;
          const dr = a0r - a1r, di = a0i - a1i;
          br[o + s] = dr * wr - di * wi;
          bi[o + s] = dr * wi + di * wr;
        }
      }
    } else if (r === 3) {
      const k3 = sg * C3;
      for (let p = 0; p < m; p++) {
        const t = offset + p * 2;
        const w1r = twc[t]!, w1i = sg * tws[t]!;
        const w2r = twc[t + 1]!, w2i = sg * tws[t + 1]!;
        const i0 = s * p;
        const o0 = s * 3 * p;
        for (let q = 0; q < s; q++) {
          const a = i0 + q;
          const a0r = ar[a]!, a0i = ai[a]!;
          const a1r = ar[a + sm]!, a1i = ai[a + sm]!;
          const a2r = ar[a + 2 * sm]!, a2i = ai[a + 2 * sm]!;
          const t1r = a1r + a2r, t1i = a1i + a2i;
          const t2r = a0r - 0.5 * t1r, t2i = a0i - 0.5 * t1i;
          // i * k3 * (a1 - a2)
          const t3r = -k3 * (a1i - a2i), t3i = k3 * (a1r - a2r);
          const o = o0 + q;
          br[o] = a0r + t1r;
          bi[o] = a0i + t1i;
          let xr_ = t2r + t3r, xi_ = t2i + t3i;
          br[o + s] = xr_ * w1r - xi_ * w1i;
          bi[o + s] = xr_ * w1i + xi_ * w1r;
          xr_ = t2r - t3r;
          xi_ = t2i - t3i;
          br[o + 2 * s] = xr_ * w2r - xi_ * w2i;
          bi[o + 2 * s] = xr_ * w2i + xi_ * w2r;
        }
      }
    } else {
      // radix 5
      const s1 = sg * S51, s2 = sg * S52;
      for (let p = 0; p < m; p++) {
        const t = offset + p * 4;
        const w1r = twc[t]!, w1i = sg * tws[t]!;
        const w2r = twc[t + 1]!, w2i = sg * tws[t + 1]!;
        const w3r = twc[t + 2]!, w3i = sg * tws[t + 2]!;
        const w4r = twc[t + 3]!, w4i = sg * tws[t + 3]!;
        const i0 = s * p;
        const o0 = s * 5 * p;
        for (let q = 0; q < s; q++) {
          const a = i0 + q;
          const a0r = ar[a]!, a0i = ai[a]!;
          const a1r = ar[a + sm]!, a1i = ai[a + sm]!;
          const a2r = ar[a + 2 * sm]!, a2i = ai[a + 2 * sm]!;
          const a3r = ar[a + 3 * sm]!, a3i = ai[a + 3 * sm]!;
          const a4r = ar[a + 4 * sm]!, a4i = ai[a + 4 * sm]!;
          const t1r = a1r + a4r, t1i = a1i + a4i;
          const t2r = a2r + a3r, t2i = a2i + a3i;
          const t3r = a1r - a4r, t3i = a1i - a4i;
          const t4r = a2r - a3r, t4i = a2i - a3i;
          const m1r = a0r + C51 * t1r + C52 * t2r, m1i = a0i + C51 * t1i + C52 * t2i;
          const m2r = a0r + C52 * t1r + C51 * t2r, m2i = a0i + C52 * t1i + C51 * t2i;
          const n1r = s1 * t3r + s2 * t4r, n1i = s1 * t3i + s2 * t4i;
          const n2r = s2 * t3r - s1 * t4r, n2i = s2 * t3i - s1 * t4i;
          const o = o0 + q;
          br[o] = a0r + t1r + t2r;
          bi[o] = a0i + t1i + t2i;
          // b1 = m1 + i n1, b4 = m1 - i n1, b2 = m2 + i n2, b3 = m2 - i n2
          let xr_ = m1r - n1i, xi_ = m1i + n1r;
          br[o + s] = xr_ * w1r - xi_ * w1i;
          bi[o + s] = xr_ * w1i + xi_ * w1r;
          xr_ = m2r - n2i;
          xi_ = m2i + n2r;
          br[o + 2 * s] = xr_ * w2r - xi_ * w2i;
          bi[o + 2 * s] = xr_ * w2i + xi_ * w2r;
          xr_ = m2r + n2i;
          xi_ = m2i - n2r;
          br[o + 3 * s] = xr_ * w3r - xi_ * w3i;
          bi[o + 3 * s] = xr_ * w3i + xi_ * w3r;
          xr_ = m1r + n1i;
          xi_ = m1i - n1r;
          br[o + 4 * s] = xr_ * w4r - xi_ * w4i;
          bi[o + 4 * s] = xr_ * w4i + xi_ * w4r;
        }
      }
    }
    nc = m;
    s *= r;
    inY = !inY;
  }
  return inY;
}

interface Bluestein {
  m: number;
  inner: ComplexFFT;
  /** chirp exp(-i pi k^2 / n), k < n */
  cr: Float64Array;
  ci: Float64Array;
  /** FFT of the conjugate chirp filter, length m */
  fr: Float64Array;
  fi: Float64Array;
  wr: Float64Array;
  wi: Float64Array;
}

/** 1D complex FFT plan for one length. Reusable; holds its own scratch. Not re-entrant. */
export class ComplexFFT {
  readonly n: number;
  private readonly stages: Stage[] = [];
  private readonly twc: Float64Array;
  private readonly tws: Float64Array;
  private readonly blue: Bluestein | null = null;
  private sr: Float64Array;
  private si: Float64Array;

  constructor(n: number) {
    if (!Number.isInteger(n) || n < 1) throw new RangeError(`bad FFT length ${n}`);
    this.n = n;
    if (!isFastSize(n)) {
      this.twc = new Float64Array(0);
      this.tws = new Float64Array(0);
      this.sr = new Float64Array(0);
      this.si = new Float64Array(0);
      this.blue = makeBluestein(n);
      return;
    }
    const radices: number[] = [];
    let k = n;
    while (k % 4 === 0) { radices.push(4); k /= 4; }
    while (k % 2 === 0) { radices.push(2); k /= 2; }
    while (k % 3 === 0) { radices.push(3); k /= 3; }
    while (k % 5 === 0) { radices.push(5); k /= 5; }
    let total = 0;
    let nc = n;
    for (const r of radices) {
      const m = nc / r;
      this.stages.push({ radix: r, offset: total });
      total += m * (r - 1);
      nc = m;
    }
    this.twc = new Float64Array(total);
    this.tws = new Float64Array(total);
    nc = n;
    for (const { radix: r, offset } of this.stages) {
      const m = nc / r;
      for (let p = 0; p < m; p++) {
        for (let j = 1; j < r; j++) {
          const a = (2 * Math.PI * p * j) / nc;
          this.twc[offset + p * (r - 1) + j - 1] = Math.cos(a);
          this.tws[offset + p * (r - 1) + j - 1] = Math.sin(a);
        }
      }
      nc = m;
    }
    this.sr = new Float64Array(n);
    this.si = new Float64Array(n);
  }

  /** True when the batched (strided) transform is available (5-smooth lengths). */
  get batchable(): boolean {
    return this.blue === null;
  }

  /** In-place unnormalised transform of re/im (length n). inverse uses exp(+i...). */
  transform(re: FloatArray, im: FloatArray, inverse = false): void {
    if (this.blue) {
      this.bluestein(re, im, inverse);
      return;
    }
    const sg = inverse ? 1 : -1;
    const n = this.n;
    if (this.stages.length === 0) return;
    if (stockham(n, 1, this.stages, this.twc, this.tws, sg, re, im, this.sr, this.si)) {
      re.set(this.sr.subarray(0, n));
      im.set(this.si.subarray(0, n));
    }
  }

  /**
   * B transforms at once on data laid out [n][B] (element j of transform b at j*B + b).
   * `scratchRe/Im` must hold n*B values. Returns true if the result is in the scratch buffers
   * (the caller can swap instead of copying).
   */
  transformBatch(
    re: FloatArray,
    im: FloatArray,
    B: number,
    scratchRe: FloatArray,
    scratchIm: FloatArray,
    inverse = false,
  ): boolean {
    if (this.blue) throw new Error('batched transform needs a 5-smooth length');
    return stockham(this.n, B, this.stages, this.twc, this.tws, inverse ? 1 : -1, re, im, scratchRe, scratchIm);
  }

  private bluestein(re: FloatArray, im: FloatArray, inverse: boolean): void {
    const b = this.blue!;
    const { n } = this;
    const { m, cr, ci, fr, fi, wr, wi } = b;
    // inverse: conj(FFT(conj(x)))
    const sg = inverse ? -1 : 1;
    for (let k = 0; k < n; k++) {
      const xr = re[k]!, xi = sg * im[k]!;
      wr[k] = xr * cr[k]! - xi * ci[k]!;
      wi[k] = xr * ci[k]! + xi * cr[k]!;
    }
    wr.fill(0, n);
    wi.fill(0, n);
    b.inner.transform(wr, wi, false);
    for (let k = 0; k < m; k++) {
      const ar = wr[k]!, ai = wi[k]!;
      wr[k] = ar * fr[k]! - ai * fi[k]!;
      wi[k] = ar * fi[k]! + ai * fr[k]!;
    }
    b.inner.transform(wr, wi, true);
    const inv = 1 / m;
    for (let k = 0; k < n; k++) {
      const ar = wr[k]! * inv, ai = wi[k]! * inv;
      re[k] = ar * cr[k]! - ai * ci[k]!;
      im[k] = sg * (ar * ci[k]! + ai * cr[k]!);
    }
  }
}

function makeBluestein(n: number): Bluestein {
  const m = nextFastSize(2 * n - 1);
  const cr = new Float64Array(n);
  const ci = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    // k^2 mod 2n keeps the angle small and exact
    const kk = (k * k) % (2 * n);
    const a = (-Math.PI * kk) / n;
    cr[k] = Math.cos(a);
    ci[k] = Math.sin(a);
  }
  const fr = new Float64Array(m);
  const fi = new Float64Array(m);
  for (let k = 0; k < n; k++) {
    fr[k] = cr[k]!;
    fi[k] = -ci[k]!;
    if (k > 0) {
      fr[m - k] = cr[k]!;
      fi[m - k] = -ci[k]!;
    }
  }
  const inner = new ComplexFFT(m);
  inner.transform(fr, fi, false);
  return { m, inner, cr, ci, fr, fi, wr: new Float64Array(m), wi: new Float64Array(m) };
}

/** Transforms processed together per tile; keeps a tile's working set in L2. */
const TILE = 16;

/** B interleaved transforms ([n][B] layout). Returns the arrays holding the result. */
function batch(
  plan: ComplexFFT,
  re: Float64Array,
  im: Float64Array,
  B: number,
  sr: Float64Array,
  si: Float64Array,
  inverse: boolean,
): [Float64Array, Float64Array] {
  if (plan.batchable) return plan.transformBatch(re, im, B, sr, si, inverse) ? [sr, si] : [re, im];
  const n = plan.n;
  const cr = sr.subarray(0, n);
  const ci = si.subarray(0, n);
  for (let b = 0; b < B; b++) {
    for (let j = 0; j < n; j++) {
      cr[j] = re[j * B + b]!;
      ci[j] = im[j * B + b]!;
    }
    plan.transform(cr, ci, inverse);
    for (let j = 0; j < n; j++) {
      re[j * B + b] = cr[j]!;
      im[j * B + b] = ci[j]!;
    }
  }
  return [re, im];
}

/**
 * Real-input 2D FFT on row-major h x w data. The spectrum is the half plane h x (floor(w/2)+1)
 * in split re/im Float32 arrays, identical in layout to numpy.fft.rfft2.
 *
 * Both passes work on tiles of TILE transforms gathered into a small Float64 buffer laid out
 * [n][TILE], so the batched Stockham kernel runs with a contiguous inner loop and in cache.
 * Rows are packed two at a time into one complex transform (z = row0 + i row1) and separated
 * using conjugate symmetry.
 */
export class RealFFT2D {
  readonly h: number;
  readonly w: number;
  /** Columns in the half spectrum. */
  readonly wc: number;
  readonly size: number;
  private readonly rowFft: ComplexFFT;
  private readonly colFft: ComplexFFT;
  private readonly tr: Float64Array;
  private readonly ti: Float64Array;
  private readonly sr: Float64Array;
  private readonly si: Float64Array;

  constructor(h: number, w: number) {
    this.h = h;
    this.w = w;
    this.wc = (w >> 1) + 1;
    this.size = h * this.wc;
    this.rowFft = new ComplexFFT(w);
    this.colFft = new ComplexFFT(h);
    const n = Math.max(h, w) * TILE;
    this.tr = new Float64Array(n);
    this.ti = new Float64Array(n);
    this.sr = new Float64Array(n);
    this.si = new Float64Array(n);
  }

  /** Allocates a spectrum pair sized for this plan. */
  spectrum(): { re: Float32Array; im: Float32Array } {
    return { re: new Float32Array(this.size), im: new Float32Array(this.size) };
  }

  /** src (h*w real) -> half spectrum (re, im). src is not modified. */
  forward(src: FloatArray, re: Float32Array, im: Float32Array): void {
    const { h, w, wc, tr, ti } = this;
    const pairs = (h + 1) >> 1;
    for (let j0 = 0; j0 < pairs; j0 += TILE) {
      const B = Math.min(TILE, pairs - j0);
      for (let j = 0; j < B; j++) {
        const y = 2 * (j0 + j);
        const o0 = y * w;
        if (y + 1 < h) {
          for (let x = 0, t = j; x < w; x++, t += B) {
            tr[t] = src[o0 + x]!;
            ti[t] = src[o0 + w + x]!;
          }
        } else {
          for (let x = 0, t = j; x < w; x++, t += B) {
            tr[t] = src[o0 + x]!;
            ti[t] = 0;
          }
        }
      }
      const [zr, zi] = batch(this.rowFft, tr, ti, B, this.sr, this.si, false);
      for (let j = 0; j < B; j++) {
        const y = 2 * (j0 + j);
        const d0 = y * wc;
        if (y + 1 >= h) {
          for (let k = 0; k < wc; k++) {
            re[d0 + k] = zr[k * B + j]!;
            im[d0 + k] = zi[k * B + j]!;
          }
          continue;
        }
        const d1 = d0 + wc;
        for (let k = 0; k < wc; k++) {
          const a = k * B + j;
          const b = (k === 0 ? 0 : w - k) * B + j;
          const akr = zr[a]!, aki = zi[a]!, ajr = zr[b]!, aji = zi[b]!;
          re[d0 + k] = 0.5 * (akr + ajr);
          im[d0 + k] = 0.5 * (aki - aji);
          re[d1 + k] = 0.5 * (aki + aji);
          im[d1 + k] = -0.5 * (akr - ajr);
        }
      }
    }
    this.columns(re, im, false);
  }

  /**
   * Half spectrum -> real h*w output, normalised (numpy irfft2 semantics: the imaginary parts
   * of the kx = 0 and kx = w/2 bins are ignored). DESTROYS re/im.
   */
  inverse(re: Float32Array, im: Float32Array, dst: FloatArray): void {
    const { h, w, wc, tr, ti } = this;
    this.columns(re, im, true);
    const scale = 1 / (h * w);
    const nyq = w % 2 === 0 ? wc - 1 : -1;
    const pairs = (h + 1) >> 1;
    for (let j0 = 0; j0 < pairs; j0 += TILE) {
      const B = Math.min(TILE, pairs - j0);
      for (let j = 0; j < B; j++) {
        const y = 2 * (j0 + j);
        const pair = y + 1 < h;
        const s0 = y * wc;
        const s1 = s0 + wc;
        for (let k = 0; k < wc; k++) {
          const edge = k === 0 || k === nyq;
          const x0r = re[s0 + k]!;
          const x0i = edge ? 0 : im[s0 + k]!;
          const x1r = pair ? re[s1 + k]! : 0;
          const x1i = !pair || edge ? 0 : im[s1 + k]!;
          const t = k * B + j;
          tr[t] = x0r - x1i;
          ti[t] = x0i + x1r;
          if (k > 0 && w - k >= wc) {
            const u = (w - k) * B + j;
            tr[u] = x0r + x1i;
            ti[u] = x1r - x0i;
          }
        }
      }
      const [zr, zi] = batch(this.rowFft, tr, ti, B, this.sr, this.si, true);
      for (let j = 0; j < B; j++) {
        const y = 2 * (j0 + j);
        const o0 = y * w;
        for (let x = 0, t = j; x < w; x++, t += B) dst[o0 + x] = zr[t]! * scale;
        if (y + 1 < h) for (let x = 0, t = j; x < w; x++, t += B) dst[o0 + w + x] = zi[t]! * scale;
      }
    }
  }

  private columns(re: Float32Array, im: Float32Array, inverse: boolean): void {
    const { h, wc, tr, ti } = this;
    for (let x0 = 0; x0 < wc; x0 += TILE) {
      const B = Math.min(TILE, wc - x0);
      for (let y = 0; y < h; y++) {
        const s = y * wc + x0;
        const t = y * B;
        for (let j = 0; j < B; j++) {
          tr[t + j] = re[s + j]!;
          ti[t + j] = im[s + j]!;
        }
      }
      const [zr, zi] = batch(this.colFft, tr, ti, B, this.sr, this.si, inverse);
      for (let y = 0; y < h; y++) {
        const s = y * wc + x0;
        const t = y * B;
        for (let j = 0; j < B; j++) {
          re[s + j] = zr[t + j]!;
          im[s + j] = zi[t + j]!;
        }
      }
    }
  }
}

/** In-place full complex 2D FFT of any size (unnormalised). Used off the hot path (estimate). */
export function fft2(re: Float64Array, im: Float64Array, h: number, w: number, inverse = false): void {
  const row = new ComplexFFT(w);
  for (let y = 0; y < h; y++) row.transform(re.subarray(y * w, y * w + w), im.subarray(y * w, y * w + w), inverse);
  const col = new ComplexFFT(h);
  const cr = new Float64Array(h);
  const ci = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      cr[y] = re[y * w + x]!;
      ci[y] = im[y * w + x]!;
    }
    col.transform(cr, ci, inverse);
    for (let y = 0; y < h; y++) {
      re[y * w + x] = cr[y]!;
      im[y * w + x] = ci[y]!;
    }
  }
}
