/**
 * Whole-image operations on RgbaImage: deblur (crop, downscale, pad, per-channel solve,
 * sharpen) and synthetic blur. Port of deblur() / blur() in reference/python/deblur.py.
 */
import { Deconvolver, padLayout, padSymmetric } from './deconv';
import { RealFFT2D } from './fft';
import { cropImage, resizeLanczos, unsharpMask } from './imageops';
import { makePsf, type Psf } from './psf';
import type { DeblurOptions, DeblurParams, Kernel, Rect, RgbaImage } from './types';
import { clampRect, roundHalfEven, throwIfAborted } from './util';

/** Engine-internal knobs used by the worker host; not part of the public contract. */
export interface PipelineHooks {
  /** Awaited between units of work (lets a worker process cancel messages). */
  pause?: () => Promise<void>;
  /** Only compute these RGB channels (others are left 0); used to split work across workers. */
  channels?: readonly number[];
}

// Plans are cheap to build but not free (twiddles, scratch); keep the last couple of sizes.
const plans = new Map<string, RealFFT2D>();
function planFor(H: number, W: number): RealFFT2D {
  const key = `${H}x${W}`;
  let p = plans.get(key);
  if (!p) {
    p = new RealFFT2D(H, W);
    if (plans.size >= 2) plans.delete(plans.keys().next().value!);
    plans.set(key, p);
  } else {
    plans.delete(key);
    plans.set(key, p);
  }
  return p;
}

let downscaled: { key: string; src: RgbaImage } | null = null;

/** 64-bit (two 32-bit lanes) multiplicative hash of the pixel bytes. */
export function fingerprint(data: Uint8ClampedArray): string {
  const words = data.byteOffset % 4 === 0 ? new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2) : new Uint32Array(data.slice().buffer);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < words.length; i++) {
    const v = words[i]!;
    a = Math.imul(a ^ v, 0x01000193);
    b = Math.imul(b + v, 0x85ebca6b) ^ (b >>> 13);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}:${data.length}`;
}

interface Prepared {
  /** Image to process (cropped and/or downscaled). */
  src: RgbaImage;
  /** Part of `src` that becomes the output. */
  inner: Rect;
  psf: Psf;
}

/**
 * Region handling: the region is processed at full resolution with real surrounding pixels as
 * context (6 PSF widths, at least 16 px: the inverse filters have long tails, and at that margin
 * a region differs from the same area of a full render by ~0.1 grey levels on average),
 * and the result is cropped to the region. maxSide is applied to the region (or the whole
 * image), and the kernel size scales with it as in the reference's _fit(); when a region is
 * also downscaled it is processed without the extra context.
 */
function prepare(image: RgbaImage, kernel: Kernel, options: DeblurOptions): Prepared {
  const region = options.region ? clampRect(options.region, image.width, image.height) : null;
  const w = region ? region.width : image.width;
  const h = region ? region.height : image.height;
  const longest = Math.max(w, h);
  const f = options.maxSide && longest > options.maxSide ? options.maxSide / longest : 1;
  const psf = makePsf(kernel.kind, Math.max(0.5, kernel.size * f), kernel.angle);

  if (f < 1) {
    const outW = Math.max(1, roundHalfEven(w * f));
    const outH = Math.max(1, roundHalfEven(h * f));
    // Live previews re-send the same picture with new parameters; the downscale is the
    // costliest step at preview size, so remember the last one (keyed by a pixel hash).
    const key = `${image.width}x${image.height}:${fingerprint(image.data)}:${region ? `${region.x},${region.y},${region.width},${region.height}` : ''}:${outW}x${outH}`;
    if (downscaled?.key !== key) {
      const base = region ? cropImage(image, region) : image;
      downscaled = { key, src: resizeLanczos(base, outW, outH) };
    }
    const src = downscaled.src;
    return { src, inner: { x: 0, y: 0, width: src.width, height: src.height }, psf };
  }
  if (!region) return { src: image, inner: { x: 0, y: 0, width: w, height: h }, psf };
  const m = Math.max(16, 6 * psf.size);
  const ctx = clampRect({ x: region.x - m, y: region.y - m, width: region.width + 2 * m, height: region.height + 2 * m }, image.width, image.height);
  return {
    src: cropImage(image, ctx),
    inner: { x: region.x - ctx.x, y: region.y - ctx.y, width: region.width, height: region.height },
    psf,
  };
}

/** Channel c of an RGBA image as float32 0..1 (np.asarray(img, float32) / 255). */
function channelPlane(img: RgbaImage, c: number): Float32Array {
  const n = img.width * img.height;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = img.data[i * 4 + c]! / 255;
  return out;
}

/** Writes the inner crop of a padded float plane into channel c, as (clip(v, 0, 1) * 255).astype(uint8). */
function writeChannel(
  plane: Float32Array,
  W: number,
  top: number,
  left: number,
  inner: Rect,
  out: RgbaImage,
  c: number,
): void {
  for (let y = 0; y < inner.height; y++) {
    const s = (top + inner.y + y) * W + left + inner.x;
    const o = y * inner.width * 4 + c;
    for (let x = 0; x < inner.width; x++) {
      let v = plane[s + x]!;
      v = v < 0 ? 0 : v > 1 ? 1 : v;
      out.data[o + x * 4] = Math.trunc(Math.fround(v * 255));
    }
  }
}

export async function deblurImage(
  image: RgbaImage,
  params: DeblurParams,
  options: DeblurOptions = {},
  hooks: PipelineHooks = {},
): Promise<RgbaImage> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);
  if (params.method === 'neural') throw new Error('The neural engine needs Web Workers, which this browser does not offer');
  const channels = [...(hooks.channels ?? [0, 1, 2])];
  const iters = Math.max(0, Math.round(params.iterations));
  const perChannel = params.method === 'rl' ? Math.max(1, iters) : 1;
  const total = channels.length * perChannel + (params.sharpen > 0 ? 1 : 0) + 1;
  let done = 0;
  const poll = async () => {
    throwIfAborted(signal);
    if (hooks.pause) {
      await hooks.pause();
      throwIfAborted(signal);
    }
  };
  const tick = async () => {
    done++;
    onProgress?.(Math.min(1, done / total));
    await poll();
  };

  const { src, inner, psf } = prepare(image, params, options);
  const h = src.height;
  const w = src.width;
  const L = padLayout(h, w, psf.size);
  const dec = new Deconvolver(psf, L.H, L.W, planFor(L.H, L.W));
  const gain =
    params.method === 'wiener' ? dec.gain(params.strength) : params.method === 'tikhonov' ? dec.gain(0, params.strength, 1e-8) : null;
  await tick();

  let out: RgbaImage = { width: inner.width, height: inner.height, data: new Uint8ClampedArray(inner.width * inner.height * 4) };
  const padded = new Float32Array(L.H * L.W);
  const result = new Float32Array(L.H * L.W);
  for (const c of channels) {
    padSymmetric(channelPlane(src, c), h, w, L, padded);
    if (gain) {
      dec.apply(padded, gain, result);
      writeChannel(result, L.W, L.top, L.left, inner, out, c);
      await tick();
    } else {
      // RL ticks once per iteration
      if (iters === 0) result.fill(0.5);
      else await dec.richardsonLucy(padded, iters, result, tick, poll);
      writeChannel(result, L.W, L.top, L.left, inner, out, c);
      if (iters === 0) await tick();
    }
  }
  // alpha passes through from the input
  for (let y = 0; y < inner.height; y++) {
    for (let x = 0; x < inner.width; x++) {
      out.data[(y * inner.width + x) * 4 + 3] = src.data[((inner.y + y) * w + inner.x + x) * 4 + 3]!;
    }
  }
  if (params.sharpen > 0) {
    out = unsharpMask(out, 1.4, Math.trunc(params.sharpen), 2, channels);
    await tick();
  }
  return out;
}

/** Deterministic standard-normal generator (mulberry32 + Box-Muller). */
export function gaussianNoise(seed: number): () => number {
  let s = seed >>> 0;
  const uniform = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    while (u === 0) u = uniform();
    const r = Math.sqrt(-2 * Math.log(u));
    const a = 2 * Math.PI * uniform();
    spare = r * Math.sin(a);
    return r * Math.cos(a);
  };
}

/**
 * Synthetic blur (reference blur()): circular convolution on the symmetric-padded image, plus
 * optional gaussian noise with std-dev `noise` (0..1 units) from a seeded generator. Unlike
 * the reference there is no implicit 2000 px downscale, and the noise sequence differs (numpy's
 * PCG64 is not reproduced), though its distribution is the same.
 */
export function blurImage(image: RgbaImage, kernel: Kernel, noise = 0, seed = 0, signal?: AbortSignal): RgbaImage {
  throwIfAborted(signal);
  const { width: w, height: h } = image;
  const psf = makePsf(kernel.kind, Math.max(0.5, kernel.size), kernel.angle);
  const L = padLayout(h, w, psf.size);
  const plan = planFor(L.H, L.W);
  const dec = new Deconvolver(psf, L.H, L.W, plan);
  const ones = { re: dec.Hr, im: dec.Hi };
  const out: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  const planes: Float32Array[] = [];
  const padded = new Float32Array(L.H * L.W);
  for (let c = 0; c < 3; c++) {
    throwIfAborted(signal);
    padSymmetric(channelPlane(image, c), h, w, L, padded);
    const res = new Float32Array(L.H * L.W);
    dec.apply(padded, ones, res);
    planes.push(res);
  }
  const rnd = noise > 0 ? gaussianNoise(seed) : null;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const s = (L.top + y) * L.W + L.left + x;
      for (let c = 0; c < 3; c++) {
        let v = planes[c]![s]!;
        if (rnd) v += noise * rnd();
        v = v < 0 ? 0 : v > 1 ? 1 : v;
        out.data[i + c] = Math.trunc(v * 255);
      }
      out.data[i + 3] = image.data[i + 3]!;
    }
  }
  return out;
}
