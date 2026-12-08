/**
 * 8-bit image operations that the Python reference delegates to Pillow. Both are ports of
 * Pillow's C code so the TypeScript engine reproduces the reference bit-for-bit:
 *
 * - `resizeLanczos`: Image.resize(..., Image.LANCZOS) (libImaging/Resample.c): separable,
 *   22-bit fixed-point coefficients, uint8 intermediate between the two passes.
 * - `unsharpMask`: ImageFilter.UnsharpMask (libImaging/UnsharpMask.c + BoxBlur.c): a three-pass
 *   extended box blur approximating a gaussian, then thresholded sharpening.
 *
 * All four RGBA channels are processed independently.
 */
import type { Rect, RgbaImage } from './types';

const PRECISION_BITS = 22;
const f32 = Math.fround;

function sinc(x: number): number {
  if (x === 0) return 1;
  x *= Math.PI;
  return Math.sin(x) / x;
}

function lanczos(x: number): number {
  return -3 <= x && x < 3 ? sinc(x) * sinc(x / 3) : 0;
}

interface Coeffs {
  ksize: number;
  bounds: Int32Array; // [xmin, count] per output
  k: Int32Array; // outSize * ksize fixed-point weights
}

function precompute(inSize: number, outSize: number): Coeffs {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = 3 * filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const bounds = new Int32Array(outSize * 2);
  const k = new Int32Array(outSize * ksize);
  const pre = new Float64Array(ksize);
  const inv = 1 / filterscale;
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    xmax -= xmin;
    let ww = 0;
    for (let x = 0; x < xmax; x++) {
      const w = lanczos((x + xmin - center + 0.5) * inv);
      pre[x] = w;
      ww += w;
    }
    for (let x = 0; x < xmax; x++) {
      const v = ww !== 0 ? pre[x]! / ww : pre[x]!;
      k[xx * ksize + x] = v < 0 ? Math.trunc(-0.5 + v * (1 << PRECISION_BITS)) : Math.trunc(0.5 + v * (1 << PRECISION_BITS));
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }
  return { ksize, bounds, k };
}

const clip8 = (ss: number) => {
  const v = ss >> PRECISION_BITS;
  return v < 0 ? 0 : v > 255 ? 255 : v;
};

/**
 * Resample along x: src w x h -> dst outW x h (RGBA). Integer arithmetic throughout (|0 keeps
 * V8 on int32: |sum| < 255 * 2^22 * 1.2 < 2^31). With `alpha` false the alpha byte is set to 255.
 */
function horizontal(src: Uint8ClampedArray, w: number, h: number, outW: number, c: Coeffs, alpha: boolean): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(outW * h * 4);
  const { ksize, bounds, k } = c;
  const half = 1 << (PRECISION_BITS - 1);
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let xx = 0; xx < outW; xx++) {
      const xmin = bounds[xx * 2]!;
      const n = bounds[xx * 2 + 1]!;
      const kb = xx * ksize;
      let s0 = half, s1 = half, s2 = half, s3 = half;
      let p = row + xmin * 4;
      for (let x = 0; x < n; x++, p += 4) {
        const kv = k[kb + x]!;
        s0 += src[p]! * kv;
        s1 += src[p + 1]! * kv;
        s2 += src[p + 2]! * kv;
        s3 += src[p + 3]! * kv;
      }
      const o = (y * outW + xx) * 4;
      dst[o] = clip8(s0);
      dst[o + 1] = clip8(s1);
      dst[o + 2] = clip8(s2);
      dst[o + 3] = alpha ? clip8(s3) : 255;
    }
  }
  return dst;
}

/** Resample along y: src w x h -> dst w x outH (RGBA). */
function vertical(src: Uint8ClampedArray, w: number, outH: number, c: Coeffs, alpha: boolean): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(w * outH * 4);
  const { ksize, bounds, k } = c;
  const half = 1 << (PRECISION_BITS - 1);
  const stride = w * 4;
  for (let yy = 0; yy < outH; yy++) {
    const ymin = bounds[yy * 2]!;
    const n = bounds[yy * 2 + 1]!;
    const kb = yy * ksize;
    for (let x = 0; x < w; x++) {
      let s0 = half, s1 = half, s2 = half, s3 = half;
      let p = ymin * stride + x * 4;
      for (let y = 0; y < n; y++, p += stride) {
        const kv = k[kb + y]!;
        s0 += src[p]! * kv;
        s1 += src[p + 1]! * kv;
        s2 += src[p + 2]! * kv;
        s3 += src[p + 3]! * kv;
      }
      const o = (yy * w + x) * 4;
      dst[o] = clip8(s0);
      dst[o + 1] = clip8(s1);
      dst[o + 2] = clip8(s2);
      dst[o + 3] = alpha ? clip8(s3) : 255;
    }
  }
  return dst;
}

function isOpaque(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

/** Pillow-exact LANCZOS resize. */
export function resizeLanczos(img: RgbaImage, outW: number, outH: number): RgbaImage {
  const { width: w, height: h } = img;
  const needH = outW !== w;
  const needV = outH !== h;
  if (!needH && !needV) return { width: w, height: h, data: new Uint8ClampedArray(img.data) };
  const horizontalFirst = !(h - outH > 0 && h - outH > (w - outW) * 2);
  let data = img.data;
  const alpha = !isOpaque(data);
  if (horizontalFirst) {
    if (needH) data = horizontal(data, w, h, outW, precompute(w, outW), alpha);
    if (needV) data = vertical(data, outW, outH, precompute(h, outH), alpha);
  } else {
    if (needV) data = vertical(data, w, outH, precompute(h, outH), alpha);
    if (needH) data = horizontal(data, w, outH, outW, precompute(w, outW), alpha);
  }
  return { width: outW, height: outH, data };
}

export function cropImage(img: RgbaImage, r: Rect): RgbaImage {
  const data = new Uint8ClampedArray(r.width * r.height * 4);
  for (let y = 0; y < r.height; y++) {
    const s = ((r.y + y) * img.width + r.x) * 4;
    data.set(img.data.subarray(s, s + r.width * 4), y * r.width * 4);
  }
  return { width: r.width, height: r.height, data };
}

// ---------------------------------------------------------------------------------------------
// Unsharp mask

function gaussianBlurRadius(radius: number, passes: number): number {
  const sigma2 = f32(f32(radius * radius) / passes);
  const L = f32(Math.sqrt(12 * sigma2 + 1));
  const l = f32(Math.floor((L - 1) / 2));
  let a = f32(f32(2 * l + 1) * f32(f32(l * f32(l + 1)) - f32(3 * sigma2)));
  a = f32(a / f32(6 * f32(sigma2 - f32(f32(l + 1) * f32(l + 1)))));
  return f32(l + a);
}

/**
 * One extended-box-blur pass (ImagingLineBoxBlur8): `src` -> `dst`, both `len` long. Edges
 * repeat the end samples; the two fractional taps carry weight fw, the inner ones ww (24-bit
 * fixed point).
 */
function boxLine(src: Uint8Array, dst: Uint8Array, len: number, radius: number, ww: number, fw: number): void {
  const last = len - 1;
  let acc = src[0]! * (radius + 1);
  for (let i = 0; i < radius; i++) acc += src[i < last ? i : last]!;
  for (let x = 0; x < len; x++) {
    const add = x + radius < last ? x + radius : last;
    const sub = x - radius - 1 > 0 ? x - radius - 1 : 0;
    const far = x + radius + 1 < last ? x + radius + 1 : last;
    acc += src[add]! - src[sub]!;
    dst[x] = ((acc * ww + (src[sub]! + src[far]!) * fw + 8388608) / 16777216) | 0;
  }
}

/** Pillow ImagingBoxBlur on one channel plane, in place: `passes` horizontal, then vertical. */
function boxBlurPlane(plane: Uint8Array, w: number, h: number, floatRadius: number, passes: number): void {
  const radius = Math.trunc(floatRadius);
  const ww = Math.trunc(f32(16777216 / f32(f32(floatRadius * 2) + 1)));
  const fw = Math.floor((16777216 - (radius * 2 + 1) * ww) / 2);
  const a = new Uint8Array(Math.max(w, h));
  const b = new Uint8Array(Math.max(w, h));
  for (let y = 0; y < h; y++) {
    const row = plane.subarray(y * w, y * w + w);
    let src: Uint8Array = row;
    for (let p = 0; p < passes; p++) {
      const dst = p % 2 === 0 ? a : b;
      boxLine(src, dst, w, radius, ww, fw);
      src = dst;
    }
    row.set(src.subarray(0, w));
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) b[y] = plane[y * w + x]!;
    let src: Uint8Array = b;
    for (let p = 0; p < passes; p++) {
      const dst = src === a ? b : a;
      boxLine(src, dst, h, radius, ww, fw);
      src = dst;
    }
    for (let y = 0; y < h; y++) plane[y * w + x] = src[y]!;
  }
}

/** Pillow ImageFilter.UnsharpMask(radius, percent, threshold) on the given RGBA channels. */
export function unsharpMask(img: RgbaImage, radius: number, percent: number, threshold: number, channels = [0, 1, 2]): RgbaImage {
  const { width: w, height: h } = img;
  const n = w * h;
  const out = new Uint8ClampedArray(img.data);
  const r = gaussianBlurRadius(f32(radius), 3);
  const pct = Math.trunc(percent);
  const plane = new Uint8Array(n);
  for (const c of channels) {
    for (let i = 0; i < n; i++) plane[i] = img.data[i * 4 + c]!;
    if (r !== 0) boxBlurPlane(plane, w, h, r, 3);
    for (let i = 0; i < n; i++) {
      const p = i * 4 + c;
      const v = img.data[p]!;
      const diff = v - plane[i]!;
      if (diff > threshold || -diff > threshold) out[p] = v + Math.trunc((diff * pct) / 100);
    }
  }
  return { width: w, height: h, data: out };
}
