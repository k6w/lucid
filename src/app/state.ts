import { AUTO_SCALE, DEFAULT_PARAMS, NEURAL_SCALES, type NeuralInfo, type DeblurParams, type Method, type Rect, type RgbaImage } from '../engine/types';
import type { LoadedImage, RenderRecord } from './context';

export type ViewMode = 'split' | 'orig' | 'result';
/** Where the current kernel came from; shown in the panel header. */
export type ParamSource = 'Manual' | 'Detected' | 'No blur' | 'Sample' | (string & {});

/** The result currently shown in the viewer. */
export interface ShownResult {
  image: RgbaImage;
  preview: boolean;
  /** Set when the result is a filmstrip entry. */
  recordId: string | null;
  neural?: NeuralInfo;
}

export interface StudioState {
  image: LoadedImage | null;
  params: DeblurParams;
  region: Rect | null;
  history: readonly RenderRecord[];
  shown: ShownResult | null;
  source: ParamSource;
  /** 0..1 from detection, null when the kernel was set by hand. */
  confidence: number | null;
  mode: ViewMode;
  live: boolean;
  /** Blur detection is running. */
  detecting: boolean;
  /** A full-quality render in progress, or null. Previews never set this. */
  job: RenderJob | null;
  /** Detection found no clear blur: the image is left alone until the user sets a kernel. */
  noBlur: boolean;
  /** Name of a file being decoded, or null. */
  opening: string | null;
}

/** Progress of the running full-quality render. */
export interface RenderJob {
  /** 0..1 as reported by the engine. */
  fraction: number;
  /** Start time on the session clock (ms). */
  startedAt: number;
}

export const HISTORY_LIMIT = 24;
export const PREVIEW_MAX_SIDE = 640;
/** Longest side of a neural preview: a few seconds on a GPU, and enough pixels to read text. */
export const NEURAL_PREVIEW_MAX_SIDE = 1280;
export const PREVIEW_DEBOUNCE_MS = 260;
export const TEST_BENCH_NOISE = 0.002;

export const initialState = (): StudioState => ({
  image: null,
  params: { ...DEFAULT_PARAMS },
  region: null,
  history: [],
  shown: null,
  source: 'Manual',
  confidence: null,
  mode: 'split',
  live: true,
  detecting: false,
  job: null,
  noBlur: false,
  opening: null,
});

/** Below this detection confidence the image is treated as sharp: no kernel is applied. */
export const LOW_CONFIDENCE = 0.2;
/** At or above this the match is called strong. */
export const STRONG_CONFIDENCE = 0.5;

/** Whether a detection result is trustworthy enough to apply and render. */
export const shouldApplyEstimate = (confidence: number): boolean =>
  Number.isFinite(confidence) && confidence >= LOW_CONFIDENCE;

export type MatchTone = 'none' | 'weak' | 'strong' | 'neutral';

/** The "Match" readout: what the panel shows next to the kernel, for every way a kernel can arrive. */
export function matchReadout(s: Pick<StudioState, 'confidence' | 'source' | 'detecting' | 'noBlur' | 'image'>): { text: string; tone: MatchTone; title: string } {
  if (s.detecting) return { text: 'Measuring…', tone: 'neutral', title: 'Measuring the blur in this image' };
  if (s.confidence != null) {
    const pct = `${Math.round(clamp(s.confidence, 0, 1) * 100)}%`;
    if (s.noBlur || !shouldApplyEstimate(s.confidence))
      return { text: `None ${pct}`, tone: 'none', title: 'No clear blur found in this image' };
    if (s.confidence < STRONG_CONFIDENCE) return { text: `Weak ${pct}`, tone: 'weak', title: 'The image only weakly supports this kernel' };
    return { text: pct, tone: 'strong', title: 'How strongly the image supports this kernel' };
  }
  if (s.source === 'Sample') return { text: 'Preset', tone: 'neutral', title: 'Known settings for this sample' };
  if (!s.image) return { text: '—', tone: 'neutral', title: 'Open an image to measure its blur' };
  return { text: 'Not measured', tone: 'neutral', title: 'Set by hand. Use Detect blur to measure it' };
}

/** "42%" for a progress fraction, clamped. */
export const percent = (fraction: number): string =>
  `${Math.round(clamp(Number.isFinite(fraction) ? fraction : 0, 0, 1) * 100)}%`;

/** Elapsed time for the progress readout: "0.4 s", "12.3 s", "1:05". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return `${s.toFixed(1)} s`;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/**
 * Seconds left for a render, once there is enough of it to extrapolate from (10% and 2 s in);
 * null before that.
 */
export function remainingMs(job: RenderJob, now: number): number | null {
  const elapsed = now - job.startedAt;
  if (job.fraction < 0.1 || elapsed < 2000 || job.fraction >= 1) return null;
  return (elapsed * (1 - job.fraction)) / job.fraction;
}

/** "about 20 s left", rounded so it does not flicker. Lower case: it follows the elapsed time. */
export function formatRemaining(ms: number): string {
  const s = ms / 1000;
  if (s < 5) return 'almost done';
  if (s < 60) return `about ${Math.ceil(s / 5) * 5} s left`;
  return `about ${Math.round(s / 60)} min left`;
}

export type SampleName = 'street' | 'menu' | 'police';

/**
 * Settings for each bundled sample. The street and menu photographs have real blur; the police car
 * was blurred with a known kernel, which is included so the classical solvers can be tried on it.
 */
export const SAMPLES: Record<SampleName, Partial<DeblurParams>> = {
  street: { method: 'neural', scale: AUTO_SCALE },
  menu: { method: 'neural', scale: AUTO_SCALE },
  police: { method: 'neural', scale: AUTO_SCALE, kind: 'motion', size: 26, angle: 4, iterations: 60 },
};

export const isSampleName = (v: string | undefined): v is SampleName => v !== undefined && Object.hasOwn(SAMPLES, v);

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Slider and input limits, matching the markup. */
export const LIMITS = {
  size: [1, 100],
  angle: [-90, 90],
  strengthLog: [-5, 0],
  iterations: [5, 150],
  sharpen: [0, 200],
} as const;

/** The noise-suppression slider is log10(strength). */
export const strengthFromSlider = (v: number): number => 10 ** v;
export const sliderFromStrength = (s: number): number =>
  clamp(Math.log10(s > 0 ? s : 1e-5), LIMITS.strengthLog[0], LIMITS.strengthLog[1]);

/** Keeps params within the ranges the controls can show. */
export function normaliseParams(p: DeblurParams): DeblurParams {
  return {
    ...p,
    size: Math.round(clamp(p.size, LIMITS.size[0], LIMITS.size[1]) * 2) / 2,
    angle: Math.round(clamp(p.angle, LIMITS.angle[0], LIMITS.angle[1])),
    scale: isScale(p.scale) ? p.scale : AUTO_SCALE,
    iterations: Math.round(clamp(p.iterations, LIMITS.iterations[0], LIMITS.iterations[1])),
    sharpen: clamp(p.sharpen, LIMITS.sharpen[0], LIMITS.sharpen[1]),
  };
}

/** True when a patch changes the blur model itself (kind, size, angle). */
export const touchesKernel = (patch: Partial<DeblurParams>): boolean =>
  'kind' in patch || 'size' in patch || 'angle' in patch;

export const METHOD_LABEL: Record<Method, string> = { neural: 'Neural', wiener: 'Wiener', rl: 'Richardson–Lucy', tikhonov: 'Tikhonov' };

/** True for a value the neural engine accepts as its working scale. */
export const isScale = (v: number): boolean => v === AUTO_SCALE || (NEURAL_SCALES as readonly number[]).includes(v);

/** Labels for the blur-length choice; longer smears are restored at a smaller scale. */
export const SCALE_LABEL: Record<string, string> = { 0: 'Auto', 1: 'Short', 0.7: 'Medium', 0.5: 'Long', 0.35: 'Very long' };

/** "26px 4°" for motion, "σ 4px" for focus blur. */
export const kernelDetail = (p: DeblurParams, neural?: NeuralInfo): string =>
  p.method === 'neural' ? `${SCALE_LABEL[neural?.scale ?? p.scale] ?? 'Auto'} blur` :
  p.kind === 'motion' ? `${p.size}px ${p.angle}°` : `σ ${p.size}px`;

export const formatMs = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

/** "photo.final.jpg" -> "lucid-photo.final.png" */
export const exportName = (name: string): string => `lucid-${name.replace(/\.[^.]+$/, '') || 'result'}.png`;

/**
 * Pastes `patch` (the size of `rect`) into a copy of `base`. Used to show a region render in place.
 * Parts of the rect outside `base` are ignored.
 */
export function compositeRegion(base: RgbaImage, patch: RgbaImage, rect: Rect): RgbaImage {
  const out = new Uint8ClampedArray(base.data);
  const x0 = Math.max(0, rect.x), y0 = Math.max(0, rect.y);
  const x1 = Math.min(base.width, rect.x + patch.width), y1 = Math.min(base.height, rect.y + patch.height);
  if (x1 > x0) {
    for (let y = y0; y < y1; y++) {
      const src = ((y - rect.y) * patch.width + (x0 - rect.x)) * 4;
      out.set(patch.data.subarray(src, src + (x1 - x0) * 4), (y * base.width + x0) * 4);
    }
  }
  return { width: base.width, height: base.height, data: out };
}
