/**
 * Blur estimation from the image alone.
 *
 * Everything is read off a Welch-averaged power spectrum of a central patch (see spectrum.ts):
 * - motion vs gaussian: a motion blur leaves a pattern of sinc^2 stripes that a ring-centred
 *   template match picks up (motion.ts), and it empties one orientation of the spectrum while
 *   keeping the perpendicular one; a gaussian blur shrinks all orientations alike. Comparing
 *   orientations of the *above-noise* energy rather than gradient anisotropy keeps strongly
 *   oriented scenes (text, poles, facades) from reading as motion.
 * - motion angle and length: the best template; long lengths refined in the spatial domain.
 * - gaussian sigma: fit of the radial fall-off with the noise plateau as a free parameter.
 * - confidence: low when the evidence is weak, and for sharp images (sigma well under 1 px).
 *
 * The straight port of the Python reference is kept in legacy.ts as the evaluation baseline.
 */
import { cropImage, resizeLanczos } from '../imageops';
import { clampRect, roundHalfEven, throwIfAborted } from '../util';
import type { BlurKind, Estimate, EstimateOptions, RgbaImage } from '../types';
import { refineLength, searchMotion } from './motion';
import { fitGaussianSigma, sectorRatio, welchSpectrum } from './spectrum';

const MAX_SIDE = 2000;
/** Side of the central patch that is analysed. */
const PATCH = 512;
/** Below this patch side there is too little to measure. */
const MIN_PATCH = 32;

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const clip01 = (v: number) => Math.min(1, Math.max(0, v));

/** Pillow convert('L') on the c x c patch at (ox, oy): ITU-R 601-2 luma, 0..1. */
function lumaPatch(img: RgbaImage, ox: number, oy: number, c: number): Float64Array {
  const out = new Float64Array(c * c);
  const d = img.data;
  for (let y = 0; y < c; y++) {
    for (let x = 0; x < c; x++) {
      const i = ((oy + y) * img.width + ox + x) * 4;
      out[y * c + x] = ((d[i]! * 19595 + d[i + 1]! * 38470 + d[i + 2]! * 7471 + 0x8000) >> 16) / 255;
    }
  }
  return out;
}

/** The measurements behind an estimate, for diagnostics and the evaluation harness. */
export interface BlurAnalysis {
  estimate: Estimate;
  /** Patch side and Welch tile side used. */
  patch: number;
  tile: number;
  /** Best motion template correlation, -1..1. */
  motionScore: number;
  /** Strongest / weakest orientation of above-noise spectral energy. */
  sectorRatio: number;
  /** Motion candidate (in analysed pixels, before undoing any downscale). */
  motionAngle: number;
  motionLengthSpectral: number;
  motionLength: number;
  /** Depth of the derivative autocorrelation dip at the refined length (negative). */
  motionDepth: number;
  sigma: number;
}

export function analyseBlur(image: RgbaImage, options: EstimateOptions = {}): BlurAnalysis {
  throwIfAborted(options.signal);
  let img = options.region ? cropImage(image, clampRect(options.region, image.width, image.height)) : image;
  let f = 1;
  if (Math.max(img.width, img.height) > MAX_SIDE) {
    f = MAX_SIDE / Math.max(img.width, img.height);
    img = resizeLanczos(img, roundHalfEven(img.width * f), roundHalfEven(img.height * f));
  }
  const c = Math.min(img.width, img.height, PATCH);
  const none: BlurAnalysis = {
    estimate: { kind: 'gaussian', size: round1(0.8 / f), angle: 0, confidence: 0 },
    patch: c,
    tile: 0,
    motionScore: 0,
    sectorRatio: 1,
    motionAngle: 0,
    motionLengthSpectral: 0,
    motionLength: 0,
    motionDepth: 0,
    sigma: 0,
  };
  if (c < MIN_PATCH) return none;
  const g = lumaPatch(img, (img.width - c) >> 1, (img.height - c) >> 1, c);
  let flat = true;
  for (let i = 1; i < g.length && flat; i++) flat = g[i] === g[0];
  if (flat) return none;

  // largest power of two no more than half the patch, so the Welch average has several tiles
  const T = Math.min(256, 2 ** Math.floor(Math.log2(c / 2)));
  const spec = welchSpectrum(g, c, T);
  throwIfAborted(options.signal);
  const ratio = sectorRatio(spec);
  const { sigma } = fitGaussianSigma(spec);
  const fit = searchMotion(spec);
  throwIfAborted(options.signal);

  let length = fit.length;
  let angle = fit.angle;
  let depth = 0;
  if (fit.score > 0) {
    const lo = Math.max(3, 0.6 * fit.length);
    const hi = Math.min(c / 2, Math.max(2.2 * fit.length, 0.45 * T));
    const r = refineLength(g, c, fit.angle, lo, hi);
    depth = r.depth;
    length = r.length;
    angle = ((((r.angle + 90) % 180) + 180) % 180) - 90;
  }

  // Motion needs both the stripe pattern and an orientation the blur has emptied.
  const resolvable = fit.length <= 0.4 * T;
  const motionEvidence = !resolvable ? 0 : Math.min(clip01((fit.score - 0.6) / 0.25), clip01((ratio - 1.6) / 1.2));
  // A template longer than 0.4 T has stripes closer than the window resolves: it degenerates into
  // a thin line through the origin, which matches the spectral streaks of straight scene edges.

  const kind: BlurKind = fit.score >= 0.65 && ratio >= 2.0 && resolvable ? 'motion' : 'gaussian';
  let estimate: Estimate;
  if (kind === 'motion') {
    estimate = { kind, size: round1(length / f), angle: round1(angle), confidence: round2(0.3 + 0.7 * motionEvidence) };
  } else {
    // sharp images fit sigma well under 1 px; anything the motion test half-liked is less sure
    const conf = clip01((sigma - 0.7) / 1.0) * (1 - 0.5 * motionEvidence);
    estimate = { kind, size: round1(Math.max(sigma, 0.8) / f), angle: 0, confidence: round2(conf) };
  }
  return {
    estimate,
    patch: c,
    tile: T,
    motionScore: fit.score,
    sectorRatio: ratio,
    motionAngle: angle,
    motionLengthSpectral: fit.length,
    motionLength: length,
    motionDepth: depth,
    sigma,
  };
}

export function estimateBlur(image: RgbaImage, options: EstimateOptions = {}): Estimate {
  return analyseBlur(image, options).estimate;
}
