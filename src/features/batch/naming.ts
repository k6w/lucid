/** Output file names and the manifest written into the zip. Pure. */
import type { DeblurParams, NeuralInfo, Rect } from '../../engine/types';
import { METHOD_LABEL, SCALE_LABEL } from '../../app/state';

/** Settings as written to the manifest. The neural engine has no kernel, strength or iteration count. */
export type ManifestSettings = DeblurParams | Pick<DeblurParams, 'method' | 'scale' | 'sharpen'>;

export const manifestSettings = (p: DeblurParams): ManifestSettings =>
  p.method === 'neural' ? { method: p.method, scale: p.scale, sharpen: p.sharpen } : { ...p };

/** Removes the extension and characters that are unsafe in zip entries or on Windows. */
export function baseName(name: string): string {
  const leaf = name.split(/[\\/]/).pop() ?? '';
  const stem = leaf.replace(/\.[^.]*$/, '');
  const clean = stem
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120);
  return clean || 'image';
}

export const imageOutputName = (sourceName: string): string => `${baseName(sourceName)}.png`;

export const frameOutputName = (index: number): string => `frame-${String(Math.max(0, Math.floor(index))).padStart(6, '0')}.png`;

/** Returns `name`, or `name-2.png`, `name-3.png`… if it is already in `taken`. Adds the result to `taken`. */
export function uniqueName(name: string, taken: Set<string>): string {
  const lower = (s: string) => s.toLowerCase();
  let out = name;
  if (taken.has(lower(out))) {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 2; taken.has(lower((out = `${stem}-${n}${ext}`))); n++);
  }
  taken.add(lower(out));
  return out;
}

export interface ManifestEntry {
  file: string;
  source: string;
  /** Seconds into the video, for frames. */
  frameTime?: number;
  frameIndex?: number;
  width: number;
  height: number;
  /** Region actually processed, clamped to this image, or null for the whole frame. */
  region: Rect | null;
  /** Settings this file was rendered with (a queue can span runs with different settings). */
  settings: ManifestSettings;
  /** How the neural engine ran on this file; absent for the classical solvers. */
  neural?: NeuralInfo;
  ms: number;
}

export interface Manifest {
  app: 'Lucid';
  createdAt: string;
  /** Studio settings when the archive was made; each file also lists its own. */
  settings: ManifestSettings;
  region: Rect | null;
  files: ManifestEntry[];
  failed: { source: string; error: string }[];
}

export function buildManifest(
  settings: DeblurParams,
  region: Rect | null,
  files: ManifestEntry[],
  failed: { source: string; error: string }[] = [],
  createdAt = new Date(),
): Manifest {
  return { app: 'Lucid', createdAt: createdAt.toISOString(), settings: manifestSettings(settings), region: region && { ...region }, files, failed };
}

/** Intersects a studio region with an image. Null region means the whole frame; returns 'outside' when they don't overlap. */
export function clampRegion(region: Rect | null, width: number, height: number): Rect | null | 'outside' {
  if (!region) return null;
  const x0 = Math.max(0, Math.round(region.x)), y0 = Math.max(0, Math.round(region.y));
  const x1 = Math.min(width, Math.round(region.x + region.width)), y1 = Math.min(height, Math.round(region.y + region.height));
  if (x1 - x0 < 1 || y1 - y0 < 1) return 'outside';
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** One line describing what a batch will apply. */
export function settingsSummary(p: DeblurParams, region: Rect | null): string {
  const parts: string[] = [];
  if (p.method === 'neural') {
    parts.push(METHOD_LABEL.neural, `${SCALE_LABEL[p.scale] ?? 'Auto'} blur length`);
  } else {
    parts.push(p.kind === 'motion' ? `Motion ${fmt(p.size)} px at ${fmt(p.angle)}°` : `Gaussian σ ${fmt(p.size)} px`);
    parts.push(p.method === 'rl' ? `${METHOD_LABEL.rl}, ${p.iterations} iterations` : `${METHOD_LABEL[p.method]} ${fmt(p.strength)}`);
  }
  if (p.sharpen > 0) parts.push(`sharpen ${fmt(p.sharpen)}%`);
  parts.push(region ? `region ${region.width} × ${region.height} at ${region.x}, ${region.y}` : 'whole frame');
  return parts.join(', ');
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
