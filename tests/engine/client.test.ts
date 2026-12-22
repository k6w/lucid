import { describe, expect, it } from 'vitest';
import { deblurImage } from '../../src/engine/pipeline';
import { DEFAULT_PARAMS, type DeblurParams } from '../../src/engine/types';
import { createEngineWith, type WorkerLike } from '../../src/worker/client';
import { serveEngine, type Restore } from '../../src/worker/host';
import type { Port } from '../../src/worker/protocol';
import { rgbaFixture, rgbDiff } from './helpers';

/**
 * Node has no Web Worker, so the client talks to the real host over an in-process channel
 * that behaves like postMessage: structured clone with transfer, delivered on a later task.
 */
function fakeWorker(restore?: Restore): WorkerLike {
  let dead = false;
  const deliver = (target: Port, message: unknown, transfer: Transferable[] = []) => {
    if (dead) return;
    const data = structuredClone(message, { transfer });
    setTimeout(() => !dead && target.onmessage?.({ data } as MessageEvent), 0);
  };
  const host: Port = { postMessage: (m, t) => deliver(worker, m, t), onmessage: null };
  const worker: WorkerLike = {
    postMessage: (m, t) => deliver(host, m, t),
    onmessage: null,
    onerror: null,
    terminate: () => {
      dead = true;
    },
  };
  serveEngine(host, restore);
  return worker;
}

const image = rgbaFixture('estimate_input');
const params: DeblurParams = { ...DEFAULT_PARAMS, method: 'wiener', size: 9, angle: 30 };

describe('worker engine client', () => {
  it('returns the same pixels as the engine run directly, and leaves the input usable', async () => {
    const engine = createEngineWith(() => fakeWorker(), { maxWorkers: 1 });
    const got = await engine.deblur(image, params);
    expect(image.data.byteLength).toBe(image.width * image.height * 4);
    expect(rgbDiff(got, await deblurImage(image, params)).max).toBe(0);
    engine.dispose();
  });

  it('splits a large deblur across workers by channel with identical output', async () => {
    const spawned: WorkerLike[] = [];
    const engine = createEngineWith(() => {
      const w = fakeWorker();
      spawned.push(w);
      return w;
    }, { maxWorkers: 3, splitThreshold: 0 });
    const seen: number[] = [];
    const got = await engine.deblur(image, { ...params, sharpen: 60 }, { onProgress: (f) => seen.push(f) });
    expect(spawned.length).toBe(3);
    expect(rgbDiff(got, await deblurImage(image, { ...params, sharpen: 60 })).max).toBe(0);
    expect(seen.at(-1)).toBeCloseTo(1, 10);
    engine.dispose();
  });

  it('blur and estimate go through the worker', async () => {
    const engine = createEngineWith(() => fakeWorker(), { maxWorkers: 1 });
    const blurred = await engine.blur(image, { kind: 'gaussian', size: 2, angle: 0 });
    expect([blurred.width, blurred.height]).toEqual([image.width, image.height]);
    const e = await engine.estimate(image);
    expect(['motion', 'gaussian']).toContain(e.kind);
    engine.dispose();
  });

  it('aborting rejects with AbortError at once and a newer request runs promptly', async () => {
    const engine = createEngineWith(() => fakeWorker(), { maxWorkers: 1 });
    const ac = new AbortController();
    let progressed = 0;
    // a long job: 400 RL iterations on 240 x 160, several seconds
    const slow = engine.deblur(image, { ...params, method: 'rl', iterations: 400 }, {
      signal: ac.signal,
      onProgress: () => progressed++,
    });
    while (progressed < 3) await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await expect(slow).rejects.toMatchObject({ name: 'AbortError' });

    const t0 = performance.now();
    const fast = await engine.deblur(image, params);
    const elapsed = performance.now() - t0;
    expect(fast.width).toBe(image.width);
    // the cancelled job stops at its next iteration instead of running to completion
    expect(elapsed).toBeLessThan(1000);
    engine.dispose();
  });

  it('rejects immediately for an already-aborted signal', async () => {
    const engine = createEngineWith(() => fakeWorker(), { maxWorkers: 1 });
    const ac = new AbortController();
    ac.abort();
    await expect(engine.deblur(image, params, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
    await expect(engine.estimate(image, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
    engine.dispose();
  });

  it('passes engine errors through and rejects pending work on dispose', async () => {
    const engine = createEngineWith(() => fakeWorker(), { maxWorkers: 1 });
    await expect(engine.deblur(image, params, { region: { x: 1000, y: 0, width: 5, height: 5 } })).rejects.toThrow(RangeError);
    const pendingJob = engine.deblur(image, { ...params, method: 'rl', iterations: 5 });
    engine.dispose();
    await expect(pendingJob).rejects.toThrow('disposed');
  });

  it('sends neural work to its own worker, started on first use, and relays phases and info', async () => {
    const seen: string[] = [];
    let spawns = 0;
    const spawnNeural = () => {
      spawns++;
      return fakeWorker(async (img, _p, o, base) => {
        o.onPhase?.({ phase: 'measure', fraction: 0.5 });
        o.onInfo?.({ scale: 0.7, backend: 'wasm', model: base });
        return img;
      });
    };
    const engine = createEngineWith(() => fakeWorker(), { maxWorkers: 1, spawnNeural, base: 'https://x.test/lucid/' });
    await engine.deblur(image, params);
    expect(spawns).toBe(0);
    const out = await engine.deblur(image, { ...params, method: 'neural' }, {
      onPhase: (p) => seen.push(p.phase),
      onInfo: (i) => seen.push(`${i.scale} ${i.model}`),
    });
    expect(rgbDiff(out, image).max).toBe(0);
    expect(spawns).toBe(1);
    expect(seen).toEqual(['measure', '0.7 https://x.test/lucid/']);
    engine.dispose();
  });
});
