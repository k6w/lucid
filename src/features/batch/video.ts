/** Pulling frames out of a <video>: seek, wait for the frame, draw it. Browser only. */
import type { RgbaImage } from '../../engine/types';

const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

const hasFrameCallback = (v: HTMLVideoElement): v is FrameCallbackVideo & Required<Pick<FrameCallbackVideo, 'requestVideoFrameCallback' | 'cancelVideoFrameCallback'>> =>
  typeof (v as FrameCallbackVideo).requestVideoFrameCallback === 'function';

export const supportsFrameCallback = (): boolean =>
  typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

function once(target: EventTarget, ok: string, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => () => {
      clearTimeout(timer);
      target.removeEventListener(ok, onOk);
      target.removeEventListener('error', onErr);
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onOk = done(resolve);
    const onErr = done(() => reject(new Error("This browser can't decode the video")));
    const onAbort = done(() => reject(abortError()));
    const timer = setTimeout(done(() => reject(new Error(`The video did not respond (${ok})`))), ms);
    target.addEventListener(ok, onOk);
    target.addEventListener('error', onErr);
    signal?.addEventListener('abort', onAbort);
  });
}

/**
 * Loads a video for reading and resolves with a finite duration. MediaRecorder WebM files report
 * Infinity until the player has seen the end, so seek far past it once to make it compute one.
 */
export async function prepareVideo(video: HTMLVideoElement, src: string): Promise<number> {
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  if (video.src !== src) {
    const loaded = once(video, 'loadedmetadata', 15_000);
    video.src = src;
    await loaded;
  } else if (video.readyState < 1) {
    await once(video, 'loadedmetadata', 15_000);
  }
  if (!video.videoWidth || !video.videoHeight) throw new Error('The video has no picture track');
  if (!Number.isFinite(video.duration)) {
    const known = once(video, 'durationchange', 8_000);
    video.currentTime = 1e7;
    await known.catch(() => undefined);
    const back = once(video, 'seeked', 8_000);
    video.currentTime = 0;
    await back.catch(() => undefined);
  }
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error("Couldn't read the video's length");
  return video.duration;
}

/**
 * Seeks and resolves once the frame at `time` is on screen. Uses requestVideoFrameCallback when
 * the browser has it; it may not fire when the seek lands on the frame already shown, so `seeked`
 * plus a short grace period backs it up.
 */
export function seekTo(video: HTMLVideoElement, time: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    let handle: number | null = null;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(grace);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      if (handle !== null && hasFrameCallback(video)) video.cancelVideoFrameCallback(handle);
    };
    const finish = () => { cleanup(); resolve(); };
    const onSeeked = () => {
      if (handle === null) finish();
      else grace = setTimeout(finish, 250);
    };
    const onError = () => { cleanup(); reject(new Error("This browser can't decode the video")); };
    const onAbort = () => { cleanup(); reject(abortError()); };
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Seeking to ${time.toFixed(3)} s timed out`)); }, 10_000);
    if (hasFrameCallback(video)) handle = video.requestVideoFrameCallback(() => { handle = null; finish(); });
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);
    video.currentTime = time;
  });
}

let scratch: HTMLCanvasElement | null = null;

/** Seeks to `time` and returns the frame's pixels at the video's natural size. */
export async function grabFrame(video: HTMLVideoElement, time: number, signal?: AbortSignal): Promise<RgbaImage> {
  await seekTo(video, time, signal);
  const width = video.videoWidth, height = video.videoHeight;
  scratch ??= document.createElement('canvas');
  scratch.width = width;
  scratch.height = height;
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available');
  ctx.drawImage(video, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  scratch.width = scratch.height = 1; // release the backing store between frames
  return { width, height, data };
}

/**
 * Plays a moment of the video muted and measures the spacing of presented frames. Returns null
 * when the browser has no requestVideoFrameCallback or the timing is too irregular to trust.
 */
export async function detectFps(video: HTMLVideoElement): Promise<number | null> {
  if (!hasFrameCallback(video)) return null;
  const times: number[] = [];
  const startAt = video.currentTime;
  await new Promise<void>((resolve) => {
    const stop = setTimeout(resolve, 1500);
    const tick = (_now: number, meta: { mediaTime: number }) => {
      times.push(meta.mediaTime);
      if (times.length >= 16) { clearTimeout(stop); resolve(); }
      else video.requestVideoFrameCallback(tick);
    };
    video.requestVideoFrameCallback(tick);
    video.play().catch(() => { clearTimeout(stop); resolve(); });
  });
  video.pause();
  await seekTo(video, startAt).catch(() => undefined);
  const deltas = times.slice(1).map((t, i) => t - times[i]!).filter((d) => d > 1e-4).sort((a, b) => a - b);
  if (deltas.length < 4) return null;
  const median = deltas[deltas.length >> 1]!;
  const fps = 1 / median;
  const common = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 120];
  const near = common.find((c) => Math.abs(c - fps) / c < 0.03);
  return near ?? (fps > 1 && fps < 240 ? Math.round(fps * 100) / 100 : null);
}
