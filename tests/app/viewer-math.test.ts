import { describe, expect, it } from 'vitest';
import {
  dialAngle, fitTransform, imageToScreen, MAX_SCALE, MIN_SCALE, percentAlong, screenToImage, zoomAt,
} from '../../src/ui/viewer-math';

describe('fitTransform', () => {
  it('fits a wide image to the width and centres it', () => {
    const t = fitTransform(1048, 548, 2000, 500);
    expect(t.scale).toBeCloseTo(0.5);
    expect(t.tx).toBeCloseTo(24);
    expect(t.ty).toBeCloseTo((548 - 250) / 2);
  });

  it('fits a tall image to the height', () => {
    const t = fitTransform(1000, 548, 500, 1000);
    expect(t.scale).toBeCloseTo(0.5);
    expect(t.ty).toBeCloseTo(24);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the cursor fixed', () => {
    const t0 = { scale: 0.5, tx: 10, ty: 20 };
    const before = screenToImage(t0, 300, 200);
    const t1 = zoomAt(t0, 3, 300, 200);
    expect(t1.scale).toBeCloseTo(1.5);
    const after = imageToScreen(t1, before.x, before.y);
    expect(after.x).toBeCloseTo(300);
    expect(after.y).toBeCloseTo(200);
  });

  it('clamps the scale', () => {
    expect(zoomAt({ scale: 1, tx: 0, ty: 0 }, 1000, 0, 0).scale).toBe(MAX_SCALE);
    expect(zoomAt({ scale: 1, tx: 0, ty: 0 }, 1e-6, 0, 0).scale).toBe(MIN_SCALE);
  });
});

describe('screen and image coordinates', () => {
  it('round-trip', () => {
    const t = { scale: 2.5, tx: -40, ty: 13 };
    const p = screenToImage(t, 120, 80);
    expect(p).toEqual({ x: 64, y: 26.8 });
    const s = imageToScreen(t, p.x, p.y);
    expect(s.x).toBeCloseTo(120);
    expect(s.y).toBeCloseTo(80);
  });
});

describe('percentAlong', () => {
  it('clamps to 0..100', () => {
    expect(percentAlong(150, 100, 200)).toBe(25);
    expect(percentAlong(0, 100, 200)).toBe(0);
    expect(percentAlong(900, 100, 200)).toBe(100);
    expect(percentAlong(5, 0, 0)).toBe(50);
  });
});

describe('dialAngle', () => {
  it('measures counter-clockwise with y pointing down', () => {
    expect(dialAngle(10, 0)).toBe(0);
    expect(dialAngle(10, -10)).toBe(45);
    expect(dialAngle(10, 10)).toBe(-45);
  });

  it('folds the opposite half onto -90..90', () => {
    expect(dialAngle(-10, 0)).toBe(0);
    expect(dialAngle(-10, -10)).toBe(-45);
    expect(dialAngle(-10, 10)).toBe(45);
    expect(dialAngle(0, -10)).toBe(90);
  });
});
