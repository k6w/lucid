/** Small helpers shared by the pipeline and estimate. */
import type { Rect } from './types';

export function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/** Python 3 round(): half to even. */
export function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Intersects a rect with the image; throws if nothing is left. */
export function clampRect(r: Rect, width: number, height: number): Rect {
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(width, Math.floor(r.x + r.width));
  const y1 = Math.min(height, Math.floor(r.y + r.height));
  if (x1 <= x0 || y1 <= y0) throw new RangeError('region does not overlap the image');
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
