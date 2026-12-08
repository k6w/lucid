import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { RgbaImage } from '../../src/engine/types';

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

interface ArrayInfo {
  file: string;
  dtype: 'uint8' | 'float32' | 'float64';
  shape: number[];
}

interface Manifest {
  arrays: Record<string, ArrayInfo>;
  cases: Record<string, Record<string, unknown>>;
}

export const manifest: Manifest = JSON.parse(readFileSync(FIXTURES + 'manifest.json', 'utf8'));

export function fixture(name: string): { data: Float64Array; shape: number[] } {
  const info = manifest.arrays[name];
  if (!info) throw new Error(`no fixture ${name}`);
  const buf = readFileSync(FIXTURES + info.file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const raw = info.dtype === 'uint8' ? new Uint8Array(ab) : info.dtype === 'float32' ? new Float32Array(ab) : new Float64Array(ab);
  return { data: Float64Array.from(raw), shape: info.shape };
}

/** An h x w x 3 uint8 fixture as an opaque RGBA image. */
export function rgbaFixture(name: string): RgbaImage {
  const { data, shape } = fixture(name);
  const [h, w] = shape as [number, number];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = data[i * 3]!;
    out[i * 4 + 1] = data[i * 3 + 1]!;
    out[i * 4 + 2] = data[i * 3 + 2]!;
    out[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

export function caseOf<T = Record<string, unknown>>(name: string): T {
  const c = manifest.cases[name];
  if (!c) throw new Error(`no case ${name}`);
  return c as T;
}

/** Deterministic uniform [0,1) generator for test data. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Per-channel absolute differences between two RGBA images (alpha ignored). */
export function rgbDiff(a: RgbaImage, b: RgbaImage): { max: number; mean: number; over1: number } {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`size ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  let max = 0;
  let sum = 0;
  let over1 = 0;
  const n = a.width * a.height;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[i * 4 + c]! - b.data[i * 4 + c]!);
      max = Math.max(max, d);
      sum += d;
      if (d > 1) over1++;
    }
  }
  return { max, mean: sum / (n * 3), over1: over1 / (n * 3) };
}

export function psnr(a: RgbaImage, b: RgbaImage): number {
  let se = 0;
  const n = a.width * a.height;
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) se += (a.data[i * 4 + c]! - b.data[i * 4 + c]!) ** 2;
  return 10 * Math.log10((255 * 255) / (se / (n * 3)));
}
