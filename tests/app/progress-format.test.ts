import { describe, expect, it } from 'vitest';
import { formatElapsed, formatRemaining, matchReadout, percent, remainingMs, shouldApplyEstimate } from '../../src/app/state';
import { pinchTransform } from '../../src/ui/viewer-math';

describe('progress readout', () => {
  it('formats percent and elapsed time', () => {
    expect(percent(0.423)).toBe('42%');
    expect(percent(-1)).toBe('0%');
    expect(percent(Number.NaN)).toBe('0%');
    expect(formatElapsed(400)).toBe('0.4 s');
    expect(formatElapsed(12_340)).toBe('12.3 s');
    expect(formatElapsed(65_000)).toBe('1:05');
  });

  it('estimates time left only once there is enough to go on', () => {
    expect(remainingMs({ fraction: 0.05, startedAt: 0 }, 10_000)).toBeNull();
    expect(remainingMs({ fraction: 0.5, startedAt: 0 }, 1_000)).toBeNull();
    expect(remainingMs({ fraction: 0.25, startedAt: 0 }, 10_000)).toBe(30_000);
    expect(formatRemaining(30_000)).toBe('about 30 s left');
    expect(formatRemaining(31_000)).toBe('about 35 s left');
    expect(formatRemaining(3_000)).toBe('almost done');
    expect(formatRemaining(150_000)).toBe('about 3 min left');
  });
});

describe('match readout', () => {
  const base = { confidence: null, source: 'Manual', detecting: false, noBlur: false, image: {} as never };
  it('covers every way a kernel arrives', () => {
    expect(matchReadout({ ...base, detecting: true }).text).toBe('Measuring…');
    expect(matchReadout({ ...base, confidence: 0.82, source: 'Detected' })).toMatchObject({ text: '82%', tone: 'strong' });
    expect(matchReadout({ ...base, confidence: 0.3, source: 'Detected' })).toMatchObject({ text: 'Weak 30%', tone: 'weak' });
    expect(matchReadout({ ...base, confidence: 0.05, source: 'No blur', noBlur: true })).toMatchObject({ text: 'None 5%', tone: 'none' });
    expect(matchReadout({ ...base, source: 'Sample' }).text).toBe('Preset');
    expect(matchReadout(base).text).toBe('Not measured');
    expect(matchReadout({ ...base, image: null }).text).toBe('—');
  });

  it('applies estimates from 0.2 up', () => {
    expect(shouldApplyEstimate(0.19)).toBe(false);
    expect(shouldApplyEstimate(0.2)).toBe(true);
    expect(shouldApplyEstimate(Number.NaN)).toBe(false);
  });
});

describe('pinch', () => {
  it('spreading two fingers zooms about their midpoint', () => {
    const t = pinchTransform({ scale: 1, tx: 0, ty: 0 }, { x: 90, y: 100 }, { x: 110, y: 100 }, { x: 80, y: 100 }, { x: 120, y: 100 });
    expect(t.scale).toBeCloseTo(2);
    // The image point under the midpoint (100,100) stays under it.
    expect((100 - t.tx) / t.scale).toBeCloseTo(100);
  });

  it('moving both fingers together pans', () => {
    const t = pinchTransform({ scale: 2, tx: 5, ty: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 30, y: 20 }, { x: 40, y: 20 });
    expect(t).toEqual({ scale: 2, tx: 35, ty: 25 });
  });
});
