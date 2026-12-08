import type { BlurKind, Method, Rect } from '../../engine/types';
import type { RenderRecord } from '../../app/context';

/**
 * Report data model. `ReportData` is also the JSON sidecar, version 1:
 *
 *   schemaVersion  number   always 1 for this layout; bumped on any breaking change
 *   generator      { name, version, userAgent }   the app and browser that produced the file
 *   generatedAt    string   ISO 8601 UTC, when the report was exported
 *   case           { reference, operator, notes }   free text typed by the user, "" when empty
 *   original       { fileName, mediaType, byteSize, sha256, width, height }
 *                  sha256 is over the original file bytes exactly as loaded
 *   enhanced       { fileName, mediaType: "image/png", byteSize, sha256, width, height }
 *                  sha256 is over the exported PNG bytes, always full frame (with a region, only the region is
 *                  deblurred and the rest of the frame is unchanged)
 *   render         { id, renderedAt (ISO 8601 UTC), elapsedMs }
 *   settings       { blurKind, size, angle, method, strength, iterations, sharpen, region }
 *                  strength is null for Richardson-Lucy; iterations is null unless method is "rl";
 *                  region is { x, y, width, height } in original pixels, or null for the whole frame
 *   statement      string   fixed caveat text
 *
 * Hashes are lowercase hex, 64 characters. Images are not embedded in the JSON.
 */
export const SCHEMA_VERSION = 1;
export const APP_NAME = 'Lucid';

export const STATEMENT =
  'The enhanced image is a computed estimate derived from the original by deconvolution. It can contain artifacts that are not in the scene. The original file should be retained and treated as the primary record.';

export interface CaseFields {
  reference: string;
  operator: string;
  notes: string;
}

export interface ReportData {
  schemaVersion: number;
  generator: { name: string; version: string; userAgent: string };
  generatedAt: string;
  case: CaseFields;
  original: { fileName: string; mediaType: string; byteSize: number; sha256: string; width: number; height: number };
  enhanced: { fileName: string; mediaType: 'image/png'; byteSize: number; sha256: string; width: number; height: number };
  render: { id: string; renderedAt: string; elapsedMs: number };
  settings: {
    blurKind: BlurKind;
    size: number;
    angle: number;
    method: Method;
    strength: number | null;
    iterations: number | null;
    sharpen: number;
    region: Rect | null;
  };
  statement: string;
}

export interface ReportInput {
  appVersion: string;
  userAgent: string;
  generatedAt: Date | string;
  caseFields: Partial<CaseFields>;
  original: { name: string; mediaType: string; byteSize: number; sha256: string; width: number; height: number };
  record: RenderRecord;
  enhanced: { byteSize: number; sha256: string };
}

const iso = (d: Date | string): string => new Date(d).toISOString();

export function enhancedFileName(originalName: string): string {
  const stem = originalName.replace(/\.[^./\\]+$/, '') || 'image';
  return `${stem}-enhanced.png`;
}

export function buildReport(input: ReportInput): ReportData {
  const { record, original, enhanced, caseFields } = input;
  const p = record.params;
  return {
    schemaVersion: SCHEMA_VERSION,
    generator: { name: APP_NAME, version: input.appVersion, userAgent: input.userAgent },
    generatedAt: iso(input.generatedAt),
    case: {
      reference: (caseFields.reference ?? '').trim(),
      operator: (caseFields.operator ?? '').trim(),
      notes: (caseFields.notes ?? '').trim(),
    },
    original: {
      fileName: original.name,
      mediaType: original.mediaType,
      byteSize: original.byteSize,
      sha256: original.sha256,
      width: original.width,
      height: original.height,
    },
    enhanced: {
      fileName: enhancedFileName(original.name),
      mediaType: 'image/png',
      byteSize: enhanced.byteSize,
      sha256: enhanced.sha256,
      width: record.result.width,
      height: record.result.height,
    },
    render: { id: record.id, renderedAt: iso(record.createdAt), elapsedMs: Math.round(record.elapsedMs) },
    settings: {
      blurKind: p.kind,
      size: p.size,
      angle: p.angle,
      method: p.method,
      strength: p.method === 'rl' ? null : p.strength,
      iterations: p.method === 'rl' ? p.iterations : null,
      sharpen: p.sharpen,
      region: record.region ? { ...record.region } : null,
    },
    statement: STATEMENT,
  };
}

export const reportToJson = (report: ReportData): string => JSON.stringify(report, null, 2) + '\n';
