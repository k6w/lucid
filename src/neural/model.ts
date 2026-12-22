/**
 * Downloads the network once and unpacks it.
 *
 * The weights are 8-bit per output channel (68.9 MB) in a few files small enough for GitHub Pages
 * and Git. They are checked against the manifest's SHA-256, kept in the Cache API, and expanded in
 * memory to the precision the graph wants. Built by tools/build_model.py.
 */

export interface TensorEntry {
  name: string;
  shape: number[];
  /** q8: one float32 step per output channel, then int8 values. f4: float32 values. */
  kind: 'q8' | 'f4';
  /** Byte offset in the joined weight file. */
  offset: number;
}

export interface Manifest {
  id: string;
  bytes: number;
  parts: { file: string; bytes: number; sha256: string }[];
  tensors: TensorEntry[];
}

export type Precision = 'fp16' | 'fp32';

const CACHE_PREFIX = 'model-lucid-';
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (v) => v.toString(16).padStart(2, '0')).join('');

/** True when the bytes match, or when the page is not a secure context and cannot hash. */
async function intact(bytes: Uint8Array<ArrayBuffer>, sha256: string): Promise<boolean> {
  if (!globalThis.crypto?.subtle) return true;
  return hex(await crypto.subtle.digest('SHA-256', bytes)) === sha256;
}

async function openCache(id: string): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined') return null;
    for (const key of await caches.keys()) if (key.startsWith(CACHE_PREFIX) && key !== CACHE_PREFIX + id) await caches.delete(key);
    return await caches.open(CACHE_PREFIX + id);
  } catch {
    // Private windows can refuse storage; the model is then downloaded every time.
    return null;
  }
}

async function download(url: string, size: number, onBytes: (n: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not download the model (${res.status})`);
  const out = new Uint8Array(size);
  let at = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > size) throw new Error('The model download has the wrong size');
    out.set(value, at);
    at += value.length;
    onBytes(value.length);
  }
  if (at !== size) throw new Error('The model download was cut short. Check the connection and try again.');
  return out;
}

/** The joined weight file. `onProgress` gets 0..1. */
export async function fetchWeights(base: string, manifest: Manifest, onProgress: (fraction: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const cache = await openCache(manifest.id);
  const out = new Uint8Array(manifest.bytes);
  let received = 0;
  const count = (n: number) => onProgress((received += n) / manifest.bytes);
  let offset = 0;
  await Promise.all(
    manifest.parts.map(async (part) => {
      const at = offset;
      offset += part.bytes;
      const url = new URL(part.file, base).href;
      const hit = await cache?.match(url).catch(() => undefined);
      if (hit) {
        const bytes = new Uint8Array(await hit.arrayBuffer());
        if (bytes.length === part.bytes && (await intact(bytes, part.sha256))) {
          out.set(bytes, at);
          count(part.bytes);
          return;
        }
        await cache?.delete(url).catch(() => false);
      }
      const bytes = await download(url, part.bytes, count);
      if (!(await intact(bytes, part.sha256))) throw new Error('The model file is damaged. Reload the page to download it again.');
      out.set(bytes, at);
      // A full disk only costs the next visit another download.
      await cache?.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {});
    }),
  );
  return out;
}

/** Expands the weights to one buffer in tensor order, the layout the ONNX graphs point into. */
export function expandWeights(bytes: Uint8Array<ArrayBuffer>, manifest: Manifest, precision: Precision): Uint8Array<ArrayBuffer> {
  const sizeOf = (t: TensorEntry) => t.shape.reduce((a, b) => a * b, 1);
  const total = manifest.tensors.reduce((sum, t) => sum + sizeOf(t), 0);
  const out = precision === 'fp16' ? new Float16Array(total) : new Float32Array(total);
  let at = 0;
  for (const t of manifest.tensors) {
    const n = sizeOf(t);
    const start = bytes.byteOffset + t.offset;
    if (t.kind === 'f4') {
      out.set(new Float32Array(bytes.buffer, start, n), at);
    } else {
      const channels = t.shape[0]!;
      const per = n / channels;
      const step = new Float32Array(bytes.buffer, start, channels);
      const q = new Int8Array(bytes.buffer, start + 4 * channels, n);
      for (let c = 0, i = 0; c < channels; c++) {
        const s = step[c]!;
        for (let k = 0; k < per; k++, i++) out[at + i] = q[i]! * s;
      }
    }
    at += n;
  }
  return new Uint8Array(out.buffer);
}
