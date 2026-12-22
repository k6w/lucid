/**
 * Choosing the working scale. The network undoes smears up to about 30 px; on a longer one it
 * hands back a picture that is still soft. Shrinking the picture shrinks the smear, at the price of
 * fine detail. So: restore a couple of busy patches at every scale and keep the scale whose result
 * is sharpest once brought back to the same size.
 */
import { cropImage, resizeLanczos } from '../engine/imageops';
import { NEURAL_SCALES, type Rect, type RgbaImage } from '../engine/types';
import { runTiled, type RunTile } from './tiles';

/** A smaller scale must beat the larger one by this factor, so ties keep the detail. */
const MARGIN = 1.03;
const PROBES = 2;

const luma = (d: Uint8ClampedArray, i: number) => d[i]! + d[i + 1]! + d[i + 2]!;

/**
 * Mean squared gradient of the image averaged over 2 x 2 blocks. The averaging keeps pixel noise
 * and compression blocks from counting as sharpness.
 */
export function sharpness({ width: w, height: h, data }: RgbaImage): number {
  const cw = w >> 1, ch = h >> 1;
  if (cw < 2 || ch < 2) return 0;
  const g = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = (2 * y * w + 2 * x) * 4;
      g[y * cw + x] = (luma(data, i) + luma(data, i + 4) + luma(data, i + w * 4) + luma(data, i + w * 4 + 4)) / 12;
    }
  }
  let sum = 0;
  for (let y = 0; y < ch - 1; y++) {
    for (let x = 0; x < cw - 1; x++) {
      const p = y * cw + x;
      sum += (g[p + 1]! - g[p]!) ** 2 + (g[p + cw]! - g[p]!) ** 2;
    }
  }
  return sum / ((cw - 1) * (ch - 1));
}

/** The windows of side `size` with the most structure, best first, not overlapping. */
export function busiestWindows(image: RgbaImage, size: number, count: number): Rect[] {
  const width = Math.min(size, image.width), height = Math.min(size, image.height);
  const steps = (length: number, win: number) => {
    const n = Math.min(12, Math.max(1, Math.ceil(((length - win) / win) * 2) + 1));
    return Array.from({ length: n }, (_, i) => (n === 1 ? (length - win) >> 1 : Math.round((i * (length - win)) / (n - 1))));
  };
  const all: { rect: Rect; score: number }[] = [];
  for (const y of steps(image.height, height)) {
    for (const x of steps(image.width, width)) {
      const rect = { x, y, width, height };
      all.push({ rect, score: sharpness(cropImage(image, rect)) });
    }
  }
  all.sort((a, b) => b.score - a.score);
  const out: Rect[] = [];
  for (const { rect } of all) {
    if (out.length === count) break;
    if (out.every((o) => Math.abs(o.x - rect.x) >= width || Math.abs(o.y - rect.y) >= height)) out.push(rect);
  }
  return out;
}

/** Picks from (scale, sharpness) pairs ordered from the largest scale down. */
export function pickScale(scores: readonly { scale: number; score: number }[]): number {
  let best = scores[0]!;
  for (const s of scores.slice(1)) if (s.score > best.score * MARGIN) best = s;
  return best.scale;
}

/** Measures every scale on the busiest patches. `onStep` gets 0..1 and may throw to cancel. */
export async function chooseScale(
  image: RgbaImage,
  tile: number,
  run: RunTile,
  onStep?: (fraction: number) => void | Promise<void>,
): Promise<number> {
  const windows = busiestWindows(image, Math.round(tile * 0.75), PROBES);
  const total = windows.length * NEURAL_SCALES.length;
  let done = 0;
  const scores: { scale: number; score: number }[] = [];
  for (const scale of NEURAL_SCALES) {
    let score = 0;
    for (const win of windows) {
      // One tile at this scale covers tile / scale source pixels around the window.
      const side = Math.floor(tile / scale);
      const width = Math.min(side, image.width), height = Math.min(side, image.height);
      const x = Math.max(0, Math.min(image.width - width, win.x + ((win.width - width) >> 1)));
      const y = Math.max(0, Math.min(image.height - height, win.y + ((win.height - height) >> 1)));
      const patch = cropImage(image, { x, y, width, height });
      const small = scale === 1 ? patch : resizeLanczos(patch, Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)));
      const restored = resizeLanczos(await runTiled(small, tile, run), width, height);
      score += sharpness(cropImage(restored, { x: win.x - x, y: win.y - y, width: win.width, height: win.height }));
      await onStep?.(++done / total);
    }
    scores.push({ scale, score });
  }
  return pickScale(scores);
}
