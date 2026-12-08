import { describe, expect, it } from 'vitest';
import { estimateBlur } from '../../src/engine/estimate';
import { estimateBlurLegacy } from '../../src/engine/estimate/legacy';
import { blurImage } from '../../src/engine/pipeline';
import type { Estimate } from '../../src/engine/types';
import { caseOf, rgbaFixture } from './helpers';

describe('estimate', () => {
  // The port reproduces the reference's numbers; results are rounded to 0.1 px / 0.1 deg /
  // 0.01 confidence like the Python, so allow one unit in the last place for float noise.
  it.each([
    ['estimate_input', 'estimate'],
    ['estimate_gaussian_input', 'estimate_gaussian'],
  ])('%s: the legacy straight port matches the Python estimate()', (input, name) => {
    const want = caseOf<Estimate>(name);
    const got = estimateBlurLegacy(rgbaFixture(input));
    expect(got.kind).toBe(want.kind);
    expect(Math.abs(got.size - want.size)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(got.angle - want.angle)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(got.confidence - want.confidence)).toBeLessThanOrEqual(0.01);
  });

  it('honours a region and rejects an aborted signal', () => {
    const img = rgbaFixture('estimate_input');
    const e = estimateBlur(img, { region: { x: 0, y: 0, width: 160, height: 160 } });
    expect(['motion', 'gaussian']).toContain(e.kind);
    const ac = new AbortController();
    ac.abort();
    expect(() => estimateBlur(img, { signal: ac.signal })).toThrow(expect.objectContaining({ name: 'AbortError' }));
  });

  it('finds a strong horizontal motion blur roughly horizontal', () => {
    const blurred = blurImage(rgbaFixture('estimate_input'), { kind: 'motion', size: 15, angle: 0 });
    const e = estimateBlur(blurred);
    expect(e.kind).toBe('motion');
    expect(Math.abs(e.angle)).toBeLessThan(15);
  });
});
