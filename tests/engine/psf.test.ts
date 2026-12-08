import { describe, expect, it } from 'vitest';
import { gaussianPsf, makePsf, motionPsf } from '../../src/engine/psf';
import type { BlurKind } from '../../src/engine/types';
import { caseOf, fixture, manifest } from './helpers';

const psfCases = Object.keys(manifest.arrays).filter((k) => k.startsWith('psf_'));

describe('PSFs', () => {
  it('has reference fixtures to compare with', () => {
    expect(psfCases.length).toBeGreaterThanOrEqual(8);
  });

  for (const name of psfCases) {
    it(`${name} matches the Python reference`, () => {
      const { kind, size, angle } = caseOf<{ kind: BlurKind; size: number; angle: number }>(name);
      const want = fixture(name);
      const got = makePsf(kind, size, angle);
      expect([got.size, got.size]).toEqual(want.shape);
      // The motion PSF reproduces Pillow's rasteriser exactly; only float rounding remains.
      for (let i = 0; i < got.data.length; i++) expect(got.data[i]).toBeCloseTo(want.data[i]!, 12);
    });
  }

  it.each([
    ['motion', 15, 0],
    ['motion', 33.3, -71],
    ['motion', 1, 45],
    ['gaussian', 0.4, 0],
    ['gaussian', 6, 0],
  ] as const)('%s %s %s is odd-sized and sums to 1', (kind, size, angle) => {
    const psf = makePsf(kind, size, angle);
    expect(psf.size % 2).toBe(1);
    expect(psf.data.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(Math.min(...psf.data)).toBeGreaterThanOrEqual(0);
  });

  it('a horizontal motion PSF spreads along a row and a vertical one along a column', () => {
    const h = motionPsf(11, 0);
    const v = motionPsf(11, 90);
    const c = (h.size - 1) / 2;
    const rowMass = (p: typeof h, y: number) => p.data.slice(y * p.size, (y + 1) * p.size).reduce((a, b) => a + b, 0);
    expect(rowMass(h, c)).toBeGreaterThan(0.5);
    expect(rowMass(v, c)).toBeLessThan(0.2);
  });

  it('a gaussian PSF has radius ceil(3 sigma) and peaks in the middle', () => {
    const g = gaussianPsf(2);
    expect(g.size).toBe(13);
    expect(Math.max(...g.data)).toBe(g.data[6 * 13 + 6]);
  });
});
