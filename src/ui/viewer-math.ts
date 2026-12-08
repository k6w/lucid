/** Pure geometry for the viewer and dial. Screen coordinates are relative to the view's top-left. */

export interface Transform {
  /** Screen px per image px. */
  scale: number;
  tx: number;
  ty: number;
}

export const MIN_SCALE = 0.03;
export const MAX_SCALE = 32;
export const FIT_MARGIN = 48;
/** Above this zoom, pixels are drawn crisp. */
export const PIXELATED_ABOVE = 2.5;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Centres the image in the view with `margin` px of total padding on each axis. */
export function fitTransform(viewW: number, viewH: number, imgW: number, imgH: number, margin = FIT_MARGIN): Transform {
  const scale = Math.max(MIN_SCALE, Math.min((viewW - margin) / imgW, (viewH - margin) / imgH));
  return { scale, tx: (viewW - imgW * scale) / 2, ty: (viewH - imgH * scale) / 2 };
}

/** Zooms by `factor` keeping the screen point (cx, cy) fixed. */
export function zoomAt(t: Transform, factor: number, cx: number, cy: number): Transform {
  const scale = clamp(t.scale * factor, MIN_SCALE, MAX_SCALE);
  const f = scale / t.scale;
  return { scale, tx: cx - (cx - t.tx) * f, ty: cy - (cy - t.ty) * f };
}

/** Zoom factor for a wheel event. */
export const wheelFactor = (deltaY: number): number => Math.exp(-deltaY * 0.0016);

export const screenToImage = (t: Transform, sx: number, sy: number) => ({ x: (sx - t.tx) / t.scale, y: (sy - t.ty) / t.scale });
export const imageToScreen = (t: Transform, ix: number, iy: number) => ({ x: ix * t.scale + t.tx, y: iy * t.scale + t.ty });

/** Position of x within [left, left+width] as a 0..100 percentage. */
export const percentAlong = (x: number, left: number, width: number): number =>
  width > 0 ? clamp(((x - left) / width) * 100, 0, 100) : 50;

/**
 * Blur angle from a pointer offset to the dial centre (dy grows downwards).
 * Motion blur is symmetric, so the result is folded to -90..90 degrees.
 */
export function dialAngle(dx: number, dy: number): number {
  let a = (Math.atan2(-dy, dx) * 180) / Math.PI;
  if (a > 90) a -= 180;
  if (a < -90) a += 180;
  return Math.round(a) || 0;
}
