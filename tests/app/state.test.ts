import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/engine/types';
import {
  compositeRegion, exportName, formatMs, kernelDetail, normaliseParams, sliderFromStrength, strengthFromSlider,
} from '../../src/app/state';

const img = (width: number, height: number, fill: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(fill) });

describe('param helpers', () => {
  it('maps the strength slider through log10', () => {
    expect(strengthFromSlider(-2)).toBeCloseTo(0.01);
    expect(sliderFromStrength(0.01)).toBeCloseTo(-2);
    expect(sliderFromStrength(0)).toBe(-5);
    expect(sliderFromStrength(10)).toBe(0);
  });

  it('clamps and rounds params to what the controls show', () => {
    const p = normaliseParams({ ...DEFAULT_PARAMS, size: 26.37, angle: -120, iterations: 400.4 });
    expect(p.size).toBe(26.5);
    expect(p.angle).toBe(-90);
    expect(p.iterations).toBe(150);
  });

  it('formats labels', () => {
    expect(kernelDetail({ ...DEFAULT_PARAMS, method: 'rl', size: 26, angle: 4 })).toBe('26px 4°');
    expect(kernelDetail(DEFAULT_PARAMS)).toBe('Auto blur');
    expect(kernelDetail(DEFAULT_PARAMS, { scale: 0.5, backend: 'webgpu', model: 'm' })).toBe('Long blur');
    expect(kernelDetail({ ...DEFAULT_PARAMS, method: 'rl', kind: 'gaussian', size: 4 })).toBe('σ 4px');
    expect(formatMs(340.2)).toBe('340 ms');
    expect(formatMs(2345)).toBe('2.3 s');
    expect(exportName('car.photo.jpg')).toBe('lucid-car.photo.png');
    expect(exportName('.jpg')).toBe('lucid-result.png');
  });
});

describe('compositeRegion', () => {
  it('pastes the patch at the rect and leaves the rest', () => {
    const out = compositeRegion(img(4, 3, 0), img(2, 2, 255), { x: 1, y: 1, width: 2, height: 2 });
    const px = (x: number, y: number) => out.data[(y * 4 + x) * 4];
    expect(px(0, 0)).toBe(0);
    expect(px(1, 1)).toBe(255);
    expect(px(2, 2)).toBe(255);
    expect(px(3, 2)).toBe(0);
  });

  it('ignores parts outside the base', () => {
    const out = compositeRegion(img(2, 2, 0), img(2, 2, 9), { x: 1, y: 1, width: 2, height: 2 });
    expect([...out.data].filter((v) => v === 9)).toHaveLength(4);
  });
});
