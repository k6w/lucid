/** Small JPEG thumbnails straight from a file, without keeping full-size pixels around. */

export async function fileThumbUrl(file: Blob, maxW = 96, maxH = 64): Promise<string> {
  const probe = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, Math.max(maxW / probe.width, maxH / probe.height));
  const w = Math.max(1, Math.round(probe.width * k)), h = Math.max(1, Math.round(probe.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(probe, 0, 0, w, h);
  probe.close();
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.8));
  return URL.createObjectURL(blob);
}
