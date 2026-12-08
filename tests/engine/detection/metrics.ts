/** Scores a blur estimator over the detection set. */
import type { Estimate, RgbaImage } from '../../../src/engine/types';
import { type DetectionCase, cases, loadCase } from './dataset';

export type Estimator = (img: RgbaImage) => Estimate;

/** A sharp image counts as a false positive when the estimator claims a blur this confidently. */
export const SHARP_CONFIDENCE = 0.3;

export interface Row {
  c: DetectionCase;
  e: Estimate;
}

export interface Metrics {
  /** Fraction of blurred cases with the right kind. */
  kindAccuracy: number;
  motionKindAccuracy: number;
  gaussianKindAccuracy: number;
  /** Over motion cases reported as motion, degrees modulo 180. */
  angleErrMedian: number;
  angleErrP90: number;
  /** |est - true| / true over correctly-typed motion cases. */
  lengthRelErrMedian: number;
  lengthRelErrP90: number;
  /** Same for gaussian sigma. */
  sigmaRelErrMedian: number;
  sigmaRelErrP90: number;
  /** Fraction of sharp crops reported with confidence >= SHARP_CONFIDENCE. */
  sharpFalsePositive: number;
  sharpConfidenceMean: number;
  /** Mean confidence over correctly-typed blurred cases. */
  blurConfidenceMean: number;
}

let images: Map<string, RgbaImage> | undefined;
export function loadAll(): Map<string, RgbaImage> {
  images ??= new Map(cases.map((c) => [c.file, loadCase(c)]));
  return images;
}

/** Runs an estimator over the main set, or over `set` when given. */
export function run(est: Estimator, set?: DetectionCase[]): Row[] {
  if (set) return set.map((c) => ({ c, e: est(loadCase(c)) }));
  const imgs = loadAll();
  return cases.map((c) => ({ c, e: est(imgs.get(c.file)!) }));
}

export function angleError(a: number, b: number): number {
  const d = Math.abs(a - b) % 180;
  return Math.min(d, 180 - d);
}

export function quantile(v: number[], q: number): number {
  if (!v.length) return NaN;
  const s = [...v].sort((x, y) => x - y);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
}

const mean = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN);

export function score(rows: Row[]): Metrics {
  const blurred = rows.filter((r) => r.c.kind !== 'none');
  const motion = blurred.filter((r) => r.c.kind === 'motion');
  const gauss = blurred.filter((r) => r.c.kind === 'gaussian');
  const sharp = rows.filter((r) => r.c.kind === 'none');
  const ok = (r: Row) => r.e.kind === r.c.kind;
  const motionOk = motion.filter(ok);
  const gaussOk = gauss.filter(ok);
  const angErr = motionOk.map((r) => angleError(r.e.angle, r.c.angle));
  const lenErr = motionOk.map((r) => Math.abs(r.e.size - r.c.size) / r.c.size);
  const sigErr = gaussOk.map((r) => Math.abs(r.e.size - r.c.size) / r.c.size);
  return {
    kindAccuracy: blurred.filter(ok).length / blurred.length,
    motionKindAccuracy: motionOk.length / motion.length,
    gaussianKindAccuracy: gaussOk.length / gauss.length,
    angleErrMedian: quantile(angErr, 0.5),
    angleErrP90: quantile(angErr, 0.9),
    lengthRelErrMedian: quantile(lenErr, 0.5),
    lengthRelErrP90: quantile(lenErr, 0.9),
    sigmaRelErrMedian: quantile(sigErr, 0.5),
    sigmaRelErrP90: quantile(sigErr, 0.9),
    sharpFalsePositive: sharp.filter((r) => r.e.confidence >= SHARP_CONFIDENCE).length / sharp.length,
    sharpConfidenceMean: mean(sharp.map((r) => r.e.confidence)),
    blurConfidenceMean: mean([...motionOk, ...gaussOk].map((r) => r.e.confidence)),
  };
}

export function formatMetrics(name: string, m: Metrics): string {
  const pct = (v: number) => (v * 100).toFixed(1) + '%';
  return [
    `${name}:`,
    `  kind accuracy        ${pct(m.kindAccuracy)} (motion ${pct(m.motionKindAccuracy)}, gaussian ${pct(m.gaussianKindAccuracy)})`,
    `  angle error          median ${m.angleErrMedian.toFixed(1)} deg, p90 ${m.angleErrP90.toFixed(1)} deg`,
    `  length rel. error    median ${pct(m.lengthRelErrMedian)}, p90 ${pct(m.lengthRelErrP90)}`,
    `  sigma rel. error     median ${pct(m.sigmaRelErrMedian)}, p90 ${pct(m.sigmaRelErrP90)}`,
    `  sharp false positive ${pct(m.sharpFalsePositive)} (mean confidence ${m.sharpConfidenceMean.toFixed(2)})`,
    `  blurred confidence   mean ${m.blurConfidenceMean.toFixed(2)}`,
  ].join('\n');
}

export function formatRows(rows: Row[]): string {
  return rows
    .map(({ c, e }) => {
      const truth = c.kind === 'none' ? 'sharp' : `${c.kind} ${c.size}${c.kind === 'motion' ? ` @${c.angle}` : ''}`;
      const got = `${e.kind} ${e.size}${e.kind === 'motion' ? ` @${e.angle}` : ''} c=${e.confidence}`;
      return `${c.file.padEnd(34)} ${truth.padEnd(18)} -> ${got}`;
    })
    .join('\n');
}
