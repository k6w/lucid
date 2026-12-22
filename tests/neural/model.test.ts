import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { expandWeights, fetchWeights, type Manifest } from '../../src/neural/model';

const DIR = 'public/models/nafnet64/';
const shipped = JSON.parse(readFileSync(`${DIR}model.json`, 'utf8')) as Manifest;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

const blob = Uint8Array.from({ length: 40 }, (_, i) => i);
const small: Manifest = {
  id: 'test', bytes: 40, tensors: [],
  parts: [{ file: 'a.bin', bytes: 24, sha256: sha(blob.subarray(0, 24)) }, { file: 'b.bin', bytes: 16, sha256: sha(blob.subarray(24)) }],
};

/** A Cache API over a Map. */
function fakeCaches() {
  const store = new Map<string, Uint8Array<ArrayBuffer>>();
  const cache = {
    match: async (u: string) => (store.has(u) ? new Response(store.get(u)) : undefined),
    put: async (u: string, r: Response) => void store.set(u, new Uint8Array(await r.arrayBuffer())),
    delete: async (u: string) => store.delete(u),
  };
  vi.stubGlobal('caches', { keys: async () => [], open: async () => cache });
  return store;
}
const serve = (bytes: Uint8Array) =>
  vi.fn(async (url: string) => new Response(new Uint8Array(url.endsWith('a.bin') ? bytes.subarray(0, 24) : bytes.subarray(24))));
const load = () => fetchWeights('https://x.test/lucid/models/', small, () => {});

afterEach(() => vi.unstubAllGlobals());

describe('model files', () => {
  it('match the manifest and fit what GitHub accepts', () => {
    expect(shipped.parts.reduce((s, p) => s + p.bytes, 0)).toBe(shipped.bytes);
    for (const p of shipped.parts) {
      expect(statSync(DIR + p.file).size).toBeLessThan(50 * 1024 * 1024);
      expect(sha(readFileSync(DIR + p.file))).toBe(p.sha256);
    }
  });

  it('expand to weights that fit half precision', { timeout: 30_000 }, () => {
    const bytes = new Uint8Array(shipped.bytes);
    let at = 0;
    for (const p of shipped.parts) {
      bytes.set(readFileSync(DIR + p.file), at);
      at += p.bytes;
    }
    const f32 = new Float32Array(expandWeights(bytes, shipped, 'fp32').buffer);
    expect(f32.length).toBe(shipped.tensors.reduce((s, t) => s + t.shape.reduce((a, b) => a * b, 1), 0));
    let max = 0;
    for (let i = 0; i < f32.length; i++) max = Math.max(max, Math.abs(f32[i]!));
    // Far inside the half-precision range (65504), and not all zero.
    expect(max).toBeGreaterThan(0.1);
    expect(max).toBeLessThan(1000);
  });

  it('expand 8-bit channels by their own step', () => {
    const buf = new ArrayBuffer(12);
    new Float32Array(buf, 0, 2).set([0.5, 2]);
    new Int8Array(buf, 8, 4).set([1, -2, 3, -4]);
    const m: Manifest = { id: 'q', bytes: 12, parts: [], tensors: [{ name: 'w', shape: [2, 2], kind: 'q8', offset: 0 }] };
    expect([...new Float32Array(expandWeights(new Uint8Array(buf), m, 'fp32').buffer)]).toEqual([0.5, -1, 6, -8]);
  });
});

describe('fetchWeights', () => {
  it('joins the parts, then serves them from the cache', async () => {
    const store = fakeCaches();
    const fetcher = serve(blob);
    vi.stubGlobal('fetch', fetcher);
    expect([...(await load())]).toEqual([...blob]);
    expect(store.size).toBe(2);
    await load();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('replaces a damaged cached part', async () => {
    const store = fakeCaches();
    const fetcher = serve(blob);
    vi.stubGlobal('fetch', fetcher);
    await load();
    store.set('https://x.test/lucid/models/a.bin', new Uint8Array(24));
    expect([...(await load())]).toEqual([...blob]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('rejects a damaged or short download and works without a cache', async () => {
    vi.stubGlobal('fetch', serve(new Uint8Array(40)));
    await expect(load()).rejects.toThrow(/damaged/);
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(3)));
    await expect(load()).rejects.toThrow(/cut short/);
    vi.stubGlobal('fetch', async () => new Response('no', { status: 404 }));
    await expect(load()).rejects.toThrow(/404/);
  });
});
