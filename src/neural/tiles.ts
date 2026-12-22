/**
 * Runs a fixed-size image-to-image network over an image of any size: overlapping tiles, blended
 * with linear ramps so no seam shows. Small tiles also suit the network, which was trained on
 * 256 px crops and averages over its whole input.
 */
import type { RgbaImage } from '../engine/types';

/** Runs the network on one planar RGB tile (3 x size x size, 0..1) and returns the same layout. */
export type RunTile = (input: Float32Array, size: number) => Promise<Float32Array>;

export const OVERLAP = 64;

/** Tile start positions along one axis; the last tile ends exactly at the edge. */
export function tileStarts(length: number, tile: number, overlap = OVERLAP): number[] {
  if (length <= tile) return [0];
  const n = Math.ceil((length - overlap) / (tile - overlap));
  return Array.from({ length: n }, (_, i) => Math.round((i * (length - tile)) / (n - 1)));
}

/** Blend weights per tile along one axis. At every pixel the weights of all tiles sum to 1. */
export function tileWeights(length: number, tile: number, starts: readonly number[], overlap = OVERLAP): Float32Array[] {
  const sum = new Float32Array(length);
  const weights = starts.map((start, i) => {
    const w = new Float32Array(tile);
    for (let p = 0; p < tile && start + p < length; p++) {
      const fromLeft = i === 0 ? 1 : (p + 1) / (overlap + 1);
      const fromRight = i === starts.length - 1 ? 1 : (tile - p) / (overlap + 1);
      w[p] = Math.min(1, fromLeft, fromRight);
      sum[start + p]! += w[p]!;
    }
    return w;
  });
  weights.forEach((w, i) => {
    for (let p = 0; p < tile && starts[i]! + p < length; p++) w[p]! /= sum[starts[i]! + p]!;
  });
  return weights;
}

/** Copies one tile out of the image as planar RGB, repeating the edge pixels beyond the border. */
export function readTile(image: RgbaImage, x0: number, y0: number, size: number, out: Float32Array): void {
  const { width: w, height: h, data } = image;
  const n = size * size;
  for (let y = 0; y < size; y++) {
    const row = Math.min(h - 1, y0 + y) * w;
    for (let x = 0; x < size; x++) {
      const s = (row + Math.min(w - 1, x0 + x)) * 4;
      const d = y * size + x;
      out[d] = data[s]! / 255;
      out[n + d] = data[s + 1]! / 255;
      out[2 * n + d] = data[s + 2]! / 255;
    }
  }
}

export const tileCount = (width: number, height: number, tile: number): number =>
  tileStarts(width, tile).length * tileStarts(height, tile).length;

/** Restores the whole image. `onTile` is awaited after each tile and may throw to cancel. */
export async function runTiled(image: RgbaImage, tile: number, run: RunTile, onTile?: () => void | Promise<void>): Promise<RgbaImage> {
  const { width: w, height: h } = image;
  const xs = tileStarts(w, tile), ys = tileStarts(h, tile);
  const wx = tileWeights(w, tile, xs), wy = tileWeights(h, tile, ys);
  // Sums for the current row of tiles only, so a 48-megapixel photo does not need 576 MB of them.
  const band = new Float32Array(w * tile * 3);
  const out = new Uint8ClampedArray(w * h * 4);
  const input = new Float32Array(3 * tile * tile);
  const n = tile * tile;
  for (let j = 0; j < ys.length; j++) {
    const y0 = ys[j]!;
    for (let i = 0; i < xs.length; i++) {
      const x0 = xs[i]!;
      readTile(image, x0, y0, tile, input);
      const res = await run(input, tile);
      const cols = Math.min(tile, w - x0), rows = Math.min(tile, h - y0);
      for (let y = 0; y < rows; y++) {
        const vy = wy[j]![y]!;
        for (let x = 0; x < cols; x++) {
          const k = vy * wx[i]![x]!;
          const s = y * tile + x;
          const d = (y * w + x0 + x) * 3;
          band[d]! += k * res[s]!;
          band[d + 1]! += k * res[n + s]!;
          band[d + 2]! += k * res[2 * n + s]!;
        }
      }
      await onTile?.();
    }
    // Rows above the next row of tiles are complete; the rest moves up to be added to.
    const done = (ys[j + 1] ?? h) - y0;
    for (let p = 0, d = y0 * w * 4; p < done * w; p++, d += 4) {
      // Uint8ClampedArray rounds and clamps.
      out[d] = band[p * 3]! * 255;
      out[d + 1] = band[p * 3 + 1]! * 255;
      out[d + 2] = band[p * 3 + 2]! * 255;
      out[d + 3] = image.data[d + 3]!;
    }
    band.copyWithin(0, done * w * 3);
    band.fill(0, band.length - done * w * 3);
  }
  return { width: w, height: h, data: out };
}
