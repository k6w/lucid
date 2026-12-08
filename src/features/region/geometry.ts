import type { Rect } from '../../engine/types';

/** Smallest region the tool allows, in image pixels. */
export const MIN_SIZE = 16;

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }

/** Resize handles by compass position; corners come first so they win where handles overlap. */
export const HANDLES = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'] as const;
export type Handle = (typeof HANDLES)[number];
export type Hit = Handle | 'move';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The rectangle spanned by two corner points, whichever way the drag went. */
export function normalise(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/**
 * Rounds to whole pixels, enforces the minimum size and moves the rect inside the bounds.
 * If the image itself is smaller than the minimum, the rect is the whole image.
 */
export function clampRect(r: Rect, bounds: Size, min = MIN_SIZE): Rect {
  const width = clamp(Math.round(r.width), Math.min(min, bounds.width), bounds.width);
  const height = clamp(Math.round(r.height), Math.min(min, bounds.height), bounds.height);
  return {
    x: clamp(Math.round(r.x), 0, bounds.width - width),
    y: clamp(Math.round(r.y), 0, bounds.height - height),
    width,
    height,
  };
}

/** Same rect, shifted by (dx, dy) and kept inside the bounds. */
export function moveRect(r: Rect, dx: number, dy: number, bounds: Size): Rect {
  return clampRect({ ...r, x: r.x + dx, y: r.y + dy }, bounds);
}

/**
 * Drags `handle` of `r` to the point `p`. The opposite edges stay put, edges stay inside the
 * bounds, and the rect never gets smaller than `min`. Edges never cross, so no flipping.
 */
export function resizeRect(r: Rect, handle: Handle, p: Point, bounds: Size, min = MIN_SIZE): Rect {
  let left = r.x, top = r.y, right = r.x + r.width, bottom = r.y + r.height;
  const mx = Math.min(min, bounds.width), my = Math.min(min, bounds.height);
  if (handle.includes('w')) left = clamp(p.x, 0, right - mx);
  if (handle.includes('e')) right = clamp(p.x, left + mx, bounds.width);
  if (handle.includes('n')) top = clamp(p.y, 0, bottom - my);
  if (handle.includes('s')) bottom = clamp(p.y, top + my, bounds.height);
  return clampRect({ x: left, y: top, width: right - left, height: bottom - top }, bounds, min);
}

/** Centre of each handle in image pixels. */
export function handlePoint(r: Rect, h: Handle): Point {
  const x = h.includes('w') ? r.x : h.includes('e') ? r.x + r.width : r.x + r.width / 2;
  const y = h.includes('n') ? r.y : h.includes('s') ? r.y + r.height : r.y + r.height / 2;
  return { x, y };
}

/**
 * What is under `p`: a handle (within `tol` image pixels of its centre), the inside of the
 * rect ('move'), or nothing. Tolerance shrinks per handle on small rects so that edge handles
 * cannot swallow the whole region.
 */
export function hitTest(r: Rect, p: Point, tol: number): Hit | null {
  const reach = Math.min(tol, Math.min(r.width, r.height) / 3);
  for (const h of HANDLES) {
    const c = handlePoint(r, h);
    if (Math.abs(p.x - c.x) <= reach && Math.abs(p.y - c.y) <= reach) return h;
  }
  const inside = p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
  return inside ? 'move' : null;
}

export const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
