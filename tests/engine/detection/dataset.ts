/**
 * Loads the blur-detection evaluation set written by reference/python/make_detection_fixtures.py:
 * 8-bit greyscale PNGs plus a manifest of ground truth.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import type { BlurKind, RgbaImage } from '../../../src/engine/types';

const DIR = fileURLToPath(new URL('../../fixtures/detection/', import.meta.url));

export interface DetectionCase {
  file: string;
  /** Photo and crop index, e.g. "sign0". */
  source: string;
  /** Ground truth; "none" is an unblurred crop. */
  kind: BlurKind | 'none';
  size: number;
  angle: number;
  noise: number;
  /** JPEG quality if the case was JPEG-compressed, else 0. */
  jpeg: number;
}

const manifest = JSON.parse(readFileSync(DIR + 'manifest.json', 'utf8'));
/** The main set: 256 px crops of the half-size photos. */
export const cases: DetectionCase[] = manifest.cases;
/** Central 512 px patches of full-size photos blurred and saved as JPEG q95, like the bundled samples. */
export const fullresCases: DetectionCase[] = manifest.fullres;

/** Minimal PNG decoder: 8-bit greyscale, non-interlaced (what Pillow writes for mode L). */
export function decodeGreyPng(buf: Uint8Array): { width: number; height: number; pixels: Uint8Array } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (p < buf.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(p + 8);
      height = dv.getUint32(p + 12);
      if (body[8] !== 8 || body[9] !== 0 || body[12] !== 0) throw new Error('only 8-bit greyscale non-interlaced PNG');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const z = new Uint8Array(idat.reduce((s, b) => s + b.length, 0));
  let o = 0;
  for (const b of idat) {
    z.set(b, o);
    o += b.length;
  }
  const raw = inflateSync(z);
  const px = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (width + 1)]!;
    const src = raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1));
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const a = x > 0 ? px[row + x - 1]! : 0;
      const b = y > 0 ? px[row - width + x]! : 0;
      const c = x > 0 && y > 0 ? px[row - width + x - 1]! : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[row + x] = (src[x]! + pred) & 255;
    }
  }
  return { width, height, pixels: px };
}

export function loadCase(c: DetectionCase): RgbaImage {
  const { width, height, pixels } = decodeGreyPng(readFileSync(DIR + c.file));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = pixels[i]!;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}
