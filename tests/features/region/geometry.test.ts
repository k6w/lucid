import { describe, expect, it } from 'vitest';
import { clampRect, hitTest, moveRect, normalise, resizeRect, sameRect } from '../../../src/features/region/geometry';

const B = { width: 200, height: 100 };

describe('normalise', () => {
  it('orders corners whichever way the drag went', () => {
    expect(normalise({ x: 50, y: 40 }, { x: 10, y: 5 })).toEqual({ x: 10, y: 5, width: 40, height: 35 });
  });
});

describe('clampRect', () => {
  it('rounds to integers', () => {
    expect(clampRect({ x: 10.4, y: 10.6, width: 30.5, height: 20.2 }, B)).toEqual({ x: 10, y: 11, width: 31, height: 20 });
  });
  it('enforces the minimum size', () => {
    const r = clampRect({ x: 10, y: 10, width: 2, height: 3 }, B);
    expect(r.width).toBe(16);
    expect(r.height).toBe(16);
  });
  it('shifts an overhanging rect back inside instead of cropping it', () => {
    expect(clampRect({ x: 190, y: -5, width: 50, height: 40 }, B)).toEqual({ x: 150, y: 0, width: 50, height: 40 });
  });
  it('caps a rect larger than the image', () => {
    expect(clampRect({ x: -10, y: -10, width: 999, height: 999 }, B)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  });
  it('handles an image smaller than the minimum', () => {
    expect(clampRect({ x: 3, y: 3, width: 4, height: 4 }, { width: 10, height: 8 })).toEqual({ x: 0, y: 0, width: 10, height: 8 });
  });
});

describe('moveRect', () => {
  it('moves and stops at the edges', () => {
    const r = { x: 10, y: 10, width: 40, height: 40 };
    expect(moveRect(r, 5, -3, B)).toEqual({ x: 15, y: 7, width: 40, height: 40 });
    expect(moveRect(r, 1000, 1000, B)).toEqual({ x: 160, y: 60, width: 40, height: 40 });
    expect(moveRect(r, -1000, -1000, B)).toEqual({ x: 0, y: 0, width: 40, height: 40 });
  });
});

describe('resizeRect', () => {
  const r = { x: 50, y: 20, width: 60, height: 40 };
  it('moves only the dragged edges', () => {
    expect(resizeRect(r, 'e', { x: 150, y: 999 }, B)).toEqual({ x: 50, y: 20, width: 100, height: 40 });
    expect(resizeRect(r, 'nw', { x: 40, y: 10 }, B)).toEqual({ x: 40, y: 10, width: 70, height: 50 });
  });
  it('does not flip past the opposite edge; stops at the minimum', () => {
    expect(resizeRect(r, 'w', { x: 500, y: 0 }, B)).toEqual({ x: 94, y: 20, width: 16, height: 40 });
    expect(resizeRect(r, 's', { x: 0, y: -50 }, B)).toEqual({ x: 50, y: 20, width: 60, height: 16 });
  });
  it('clamps to the image', () => {
    expect(resizeRect(r, 'se', { x: 900, y: 900 }, B)).toEqual({ x: 50, y: 20, width: 150, height: 80 });
    expect(resizeRect(r, 'nw', { x: -30, y: -30 }, B)).toEqual({ x: 0, y: 0, width: 110, height: 60 });
  });
});

describe('hitTest', () => {
  const r = { x: 50, y: 20, width: 60, height: 40 };
  it('finds corner and edge handles within tolerance', () => {
    expect(hitTest(r, { x: 51, y: 21 }, 4)).toBe('nw');
    expect(hitTest(r, { x: 110, y: 60 }, 4)).toBe('se');
    expect(hitTest(r, { x: 80, y: 19 }, 4)).toBe('n');
    expect(hitTest(r, { x: 112, y: 40 }, 4)).toBe('e');
  });
  it('treats the inside as move and the outside as nothing', () => {
    expect(hitTest(r, { x: 80, y: 40 }, 4)).toBe('move');
    expect(hitTest(r, { x: 10, y: 10 }, 4)).toBeNull();
  });
  it('keeps the middle of a small rect grabbable for moving', () => {
    const small = { x: 10, y: 10, width: 16, height: 16 };
    expect(hitTest(small, { x: 18, y: 18 }, 12)).toBe('move');
  });
});

describe('sameRect', () => {
  it('compares by value and treats null carefully', () => {
    expect(sameRect({ x: 1, y: 2, width: 3, height: 4 }, { x: 1, y: 2, width: 3, height: 4 })).toBe(true);
    expect(sameRect(null, null)).toBe(true);
    expect(sameRect(null, { x: 0, y: 0, width: 1, height: 1 })).toBe(false);
  });
});
