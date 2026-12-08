import { DEFAULT_PARAMS, type DeblurParams, type Method, type Rect, type RgbaImage } from '../engine/types';
import type { LoadedImage, RenderRecord } from './context';

export type ViewMode = 'split' | 'orig' | 'result';
/** Where the current kernel came from; shown in the panel header. */
export type ParamSource = 'Manual' | 'Detected' | 'Sample' | (string & {});

/** The result currently shown in the viewer. */
export interface ShownResult {
  image: RgbaImage;
  preview: boolean;
  /** Set when the result is a filmstrip entry. */
  recordId: string | null;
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
}

export const HISTORY_LIMIT = 24;
export const PREVIEW_MAX_SIDE = 640;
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
});

export type SampleName = 'police' | 'sign' | 'cafe';

/** Settings that recover each bundled sample. */
export const SAMPLES: Record<SampleName, Partial<DeblurParams>> = {
  police: { kind: 'motion', size: 26, angle: 4, method: 'rl', iterations: 60 },
  sign: { kind: 'gaussian', size: 4, angle: 0, method: 'rl', iterations: 80 },
  cafe: { kind: 'motion', size: 16, angle: 40, method: 'rl', iterations: 60 },
};

export const isSampleName = (v: string | undefined): v is SampleName => v === 'police' || v === 'sign' || v === 'cafe';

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
    iterations: Math.round(clamp(p.iterations, LIMITS.iterations[0], LIMITS.iterations[1])),
    sharpen: clamp(p.sharpen, LIMITS.sharpen[0], LIMITS.sharpen[1]),
  };
}

/** True when a patch changes the blur model itself (kind, size, angle). */
export const touchesKernel = (patch: Partial<DeblurParams>): boolean =>
  'kind' in patch || 'size' in patch || 'angle' in patch;

export const METHOD_LABEL: Record<Method, string> = { wiener: 'Wiener', rl: 'Richardson–Lucy', tikhonov: 'Tikhonov' };

/** "26px 4°" for motion, "σ 4px" for focus blur. */
export const kernelDetail = (p: DeblurParams): string =>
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
