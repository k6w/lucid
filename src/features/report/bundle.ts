import type { RgbaImage } from '../../engine/types';
import type { LoadedImage, RenderRecord } from '../../app/context';
import { downloadBlob, encodePng } from '../../ui/image-io';
import { version } from '../../../package.json';
import { renderReportHtml, type ReportImages } from './html';
import { sha256Hex } from './hash';
import { buildReport, reportToJson, type CaseFields, type ReportData } from './model';

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });

async function cropPng(pixels: RgbaImage, rect: NonNullable<RenderRecord['region']>): Promise<Blob> {
  const { width: w, data } = pixels;
  const out = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y++) {
    const start = ((rect.y + y) * w + rect.x) * 4;
    out.set(data.subarray(start, start + rect.width * 4), y * rect.width * 4);
  }
  return encodePng({ width: rect.width, height: rect.height, data: out });
}

export interface Bundle {
  report: ReportData;
  html: string;
  json: string;
  baseName: string;
  /** The exact enhanced PNG bytes that were hashed. */
  png: Blob;
}

/** Hashes the files, encodes the images and produces both export documents. */
export async function buildBundle(image: LoadedImage, record: RenderRecord, caseFields: Partial<CaseFields>): Promise<Bundle> {
  const [originalSha, enhancedPng] = await Promise.all([sha256Hex(image.file), encodePng(record.result)]);
  const enhancedSha = await sha256Hex(enhancedPng);
  const now = new Date();
  const report = buildReport({
    appVersion: version,
    userAgent: navigator.userAgent,
    generatedAt: now,
    caseFields,
    original: {
      name: image.name,
      mediaType: image.file.type || 'unknown',
      byteSize: image.file.size,
      sha256: originalSha,
      width: image.pixels.width,
      height: image.pixels.height,
    },
    record,
    enhanced: { byteSize: enhancedPng.size, sha256: enhancedSha },
  });
  const images: ReportImages = {
    original: await blobToDataUrl(/^image\/(jpeg|png|webp|gif|avif)$/.test(image.file.type) ? image.file : await encodePng(image.pixels)),
    enhanced: await blobToDataUrl(enhancedPng),
  };
  if (record.region) {
    images.crop = await blobToDataUrl(await cropPng(image.pixels, record.region));
    images.enhancedCrop = await blobToDataUrl(await cropPng(record.result, record.region));
  }
  const stem = image.name.replace(/\.[^./\\]+$/, '').replace(/[^\w.-]+/g, '_') || 'image';
  return { report, html: renderReportHtml(report, images), json: reportToJson(report), png: enhancedPng, baseName: `lucid-report-${stem}-${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}` };
}

export const saveText = (text: string, type: string, filename: string): void => downloadBlob(new Blob([text], { type }), filename);
