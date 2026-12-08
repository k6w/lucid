import { describe, expect, it } from 'vitest';
import { MAX_FRAMES, formatTime, planFrames } from '../../../src/features/batch/schedule';

const idx = (p: ReturnType<typeof planFrames>) => p.frames.map((f) => f.index);

describe('planFrames', () => {
  it('steps by frames from start to end inclusive', () => {
    const p = planFrames({ duration: 10, start: 1, end: 2, step: 10, unit: 'frames', fps: 30 });
    expect(idx(p)).toEqual([30, 40, 50, 60]);
    expect(p.total).toBe(4);
    expect(p.truncated).toBe(false);
    expect(p.frames[0]!.time).toBeCloseTo(30.5 / 30);
  });

  it('steps by seconds', () => {
    const p = planFrames({ duration: 3, start: 0, end: 3, step: 1, unit: 'seconds', fps: 25 });
    // 3 s at 25 fps has frames 0..74; t=3 is past the last frame and clamps to it
    expect(idx(p)).toEqual([0, 25, 50]);
  });

  it('seek targets sit in the middle of each frame', () => {
    const p = planFrames({ duration: 1, start: 0, end: 1, step: 1, unit: 'frames', fps: 10 });
    expect(p.frames.map((f) => +f.time.toFixed(3))).toEqual([0.05, 0.15, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.95]);
  });

  it('caps the number of frames and reports the full count', () => {
    const p = planFrames({ duration: 60, start: 0, end: 60, step: 1, unit: 'frames', fps: 30 });
    expect(p.frames).toHaveLength(MAX_FRAMES);
    expect(p.total).toBe(1800);
    expect(p.truncated).toBe(true);
    expect(planFrames({ duration: 60, start: 0, end: 60, step: 1, unit: 'frames', fps: 30, cap: 5 }).frames).toHaveLength(5);
  });

  it('clamps start and end into the video', () => {
    const p = planFrames({ duration: 2, start: -5, end: 99, step: 1, unit: 'seconds', fps: 10 });
    expect(idx(p)).toEqual([0, 10]);
    expect(p.frames.at(-1)!.time).toBeLessThan(2);
    const q = planFrames({ duration: 2, start: 1.5, end: 1, step: 1, unit: 'seconds', fps: 10 });
    expect(idx(q)).toEqual([15]);
  });

  it('never steps less than one frame', () => {
    const p = planFrames({ duration: 1, start: 0, end: 0.3, step: 0.001, unit: 'seconds', fps: 10 });
    expect(idx(p)).toEqual([0, 1, 2, 3]);
    expect(planFrames({ duration: 1, start: 0, end: 0.2, step: 0, unit: 'frames', fps: 10 }).stepSeconds).toBeCloseTo(0.1);
  });

  it('gives nothing for an empty or unknown-length video', () => {
    expect(planFrames({ duration: 0, start: 0, end: 0, step: 1, unit: 'frames', fps: 30 }).frames).toEqual([]);
    expect(planFrames({ duration: NaN, start: 0, end: 1, step: 1, unit: 'frames', fps: 30 }).frames).toEqual([]);
  });

  it('falls back to 30 fps for a bad frame rate', () => {
    expect(idx(planFrames({ duration: 1, start: 0, end: 1, step: 15, unit: 'frames', fps: NaN }))).toEqual([0, 15]);
  });
});

describe('formatTime', () => {
  it('formats minutes and milliseconds', () => {
    expect(formatTime(0)).toBe('0:00.000');
    expect(formatTime(4.25)).toBe('0:04.250');
    expect(formatTime(75.5)).toBe('1:15.500');
  });
});
