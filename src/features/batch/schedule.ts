/** Which video frames to pull: pure arithmetic, no DOM. */

export const MAX_FRAMES = 300;

export type StepUnit = 'frames' | 'seconds';

export interface FramePlanInput {
  /** Video length in seconds. */
  duration: number;
  /** Seconds. Clamped to 0..duration. */
  start: number;
  /** Seconds. Clamped to start..duration. */
  end: number;
  step: number;
  unit: StepUnit;
  /** Frames per second, used to turn frame steps into seconds and to number frames. */
  fps: number;
  cap?: number;
}

export interface PlannedFrame {
  /** 0-based frame number, from `time * fps`. */
  index: number;
  /** Seek target in seconds: the middle of the frame, so rounding never lands on its neighbour. */
  time: number;
}

export interface FramePlan {
  frames: PlannedFrame[];
  /** How many frames the range and step would give without the cap. */
  total: number;
  truncated: boolean;
  /** Step in seconds actually used. */
  stepSeconds: number;
}

const finite = (n: number, fallback: number) => (Number.isFinite(n) ? n : fallback);

export function planFrames(input: FramePlanInput): FramePlan {
  const cap = Math.max(1, Math.floor(input.cap ?? MAX_FRAMES));
  const fps = Math.max(1, finite(input.fps, 30));
  const duration = Math.max(0, finite(input.duration, 0));
  const frameLen = 1 / fps;
  const lastFrame = Math.max(0, Math.ceil(duration * fps - 1e-6) - 1);
  const start = Math.min(Math.max(0, finite(input.start, 0)), duration);
  const end = Math.min(Math.max(start, finite(input.end, duration)), duration);
  const rawStep = Math.max(0, finite(input.step, 1));
  // A frame step is a whole number of frames, at least one.
  const stepSeconds = input.unit === 'frames' ? Math.max(1, Math.round(rawStep)) * frameLen : Math.max(frameLen, rawStep);

  if (duration <= 0) return { frames: [], total: 0, truncated: false, stepSeconds };

  const first = Math.min(lastFrame, Math.floor(start * fps + 1e-6));
  const last = Math.min(lastFrame, Math.max(first, Math.floor(end * fps + 1e-6)));
  const span = (last - first) / fps;
  const total = Math.floor(span / stepSeconds + 1e-6) + 1;
  const frames: PlannedFrame[] = [];
  let prev = -1;
  for (let i = 0; i < total && frames.length < cap; i++) {
    const index = Math.min(last, first + Math.round((i * stepSeconds) * fps));
    if (index === prev) continue;
    prev = index;
    frames.push({ index, time: (index + 0.5) / fps });
  }
  return { frames, total, truncated: total > cap, stepSeconds };
}

/** "0:04.250" style label for a time in seconds. */
export function formatTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(3).padStart(6, '0')}`;
}
