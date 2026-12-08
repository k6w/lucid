import type { RgbaImage } from '../engine/types';

type Canvas2D = { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D };

function canvas2d(width: number, height: number): Canvas2D {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available');
  return { canvas, ctx };
}

export const looksLikeImage = (file: Blob): boolean => !file.type || file.type.startsWith('image/');

/** Decodes an image file to RGBA pixels (EXIF orientation applied). */
export async function decodeImage(file: Blob): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { ctx } = canvas2d(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, 0, 0);
    const { width, height, data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width, height, data };
  } finally {
    bitmap.close();
  }
}

const toImageData = (image: RgbaImage): ImageData =>
  new ImageData(new Uint8ClampedArray(image.data.buffer as ArrayBuffer, image.data.byteOffset, image.data.length), image.width, image.height);

/** Draws `image` into `canvas`, resizing the canvas to the image. */
export function drawToCanvas(canvas: HTMLCanvasElement, image: RgbaImage): void {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.putImageData(toImageData(image), 0, 0);
}

/** Encodes pixels as PNG. */
export async function encodePng(image: RgbaImage): Promise<Blob> {
  const { canvas, ctx } = canvas2d(image.width, image.height);
  ctx.putImageData(toImageData(image), 0, 0);
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/png' });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
  );
}

/** A small JPEG object URL for filmstrip cells. Caller revokes it. */
export async function thumbnailUrl(image: RgbaImage, maxW = 224, maxH = 128): Promise<string> {
  const k = Math.min(1, Math.max(maxW / image.width, maxH / image.height));
  const w = Math.max(1, Math.round(image.width * k)), h = Math.max(1, Math.round(image.height * k));
  const full = canvas2d(image.width, image.height);
  full.ctx.putImageData(toImageData(image), 0, 0);
  const small = canvas2d(w, h);
  small.ctx.drawImage(full.canvas, 0, 0, w, h);
  const blob =
    'convertToBlob' in small.canvas
      ? await small.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
      : await new Promise<Blob>((res, rej) =>
          (small.canvas as HTMLCanvasElement).toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.85),
        );
  return URL.createObjectURL(blob);
}

/** Saves a blob through a temporary link. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
