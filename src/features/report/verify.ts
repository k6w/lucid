import { isSha256Hex, sha256Hex } from './hash';
import { SCHEMA_VERSION, type ReportData } from './model';

export type VerifyOutcome = 'original' | 'enhanced' | 'neither';

export type ParsedReport = { ok: true; report: ReportData } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parses a report JSON sidecar and checks the parts verification depends on. */
export function parseReport(text: string): ParsedReport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not valid JSON.' };
  }
  if (!isObj(data) || typeof data.schemaVersion !== 'number') return { ok: false, error: 'This is not a Lucid report (no schemaVersion).' };
  // Version 1 recorded the same hashes, so older reports verify the same way.
  if (data.schemaVersion !== 1 && data.schemaVersion !== SCHEMA_VERSION) return { ok: false, error: `Unsupported report schema version ${data.schemaVersion}.` };
  const { original, enhanced } = data;
  if (!isObj(original) || !isSha256Hex(original.sha256)) return { ok: false, error: 'The report has no valid original SHA-256.' };
  if (!isObj(enhanced) || !isSha256Hex(enhanced.sha256)) return { ok: false, error: 'The report has no valid enhanced SHA-256.' };
  return { ok: true, report: data as unknown as ReportData };
}

/** Compares a computed SHA-256 (hex) with the hashes recorded in the report. */
export function matchHash(report: ReportData, sha256: string): VerifyOutcome {
  const h = sha256.toLowerCase();
  if (h === report.original.sha256) return 'original';
  if (h === report.enhanced.sha256) return 'enhanced';
  return 'neither';
}

export async function verifyFile(report: ReportData, file: Blob): Promise<{ sha256: string; outcome: VerifyOutcome }> {
  const sha256 = await sha256Hex(file);
  return { sha256, outcome: matchHash(report, sha256) };
}
