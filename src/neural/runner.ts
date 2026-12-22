/**
 * The network on ONNX Runtime Web. Tries the GPU in half precision, then in full precision, then
 * the CPU, moving on when a backend cannot start, fails, or returns values that are not numbers.
 */
import * as ort from 'onnxruntime-web/webgpu';
import type { Backend, EnginePhase } from '../engine/types';
import { expandWeights, fetchWeights, type Manifest, type Precision } from './model';
import type { TileRunner } from './restore';

interface Attempt {
  backend: Backend;
  precision: Precision;
  tile: number;
}

const CPU: Attempt = { backend: 'wasm', precision: 'fp32', tile: 256 };

async function attempts(): Promise<Attempt[]> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(o?: object): Promise<{ features: Set<string>; info?: { isFallbackAdapter?: boolean } } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  // A software adapter is slower than running on the CPU directly.
  if (!adapter || adapter.info?.isFallbackAdapter) return [CPU];
  const list: Attempt[] = [];
  if (adapter.features.has('shader-f16') && typeof Float16Array !== 'undefined') list.push({ backend: 'webgpu', precision: 'fp16', tile: 384 });
  list.push({ backend: 'webgpu', precision: 'fp32', tile: 384 }, CPU);
  return list;
}

const allFinite = (v: ArrayLike<number>): boolean => {
  for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i]!)) return false;
  return true;
};

/** `base` is the site root: models/ and ort/ sit next to index.html. */
export async function createRunner(base: string, onPhase: (p: EnginePhase) => void): Promise<TileRunner> {
  ort.env.wasm.wasmPaths = new URL(`ort/${ort.env.versions.web ?? ''}/`, base).href;
  // Threads need cross-origin isolation, which the service worker provides on GitHub Pages.
  ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(8, Math.max(1, Math.ceil((navigator.hardwareConcurrency || 2) / 2))) : 1;
  ort.env.logLevel = 'error';

  const models = new URL('models/nafnet64/', base).href;
  const res = await fetch(new URL('model.json', models));
  if (!res.ok) throw new Error(`Could not download the model (${res.status})`);
  const manifest = (await res.json()) as Manifest;
  onPhase({ phase: 'download', fraction: 0 });

  const queue = await attempts();
  let current = queue.shift()!;

  async function open(a: Attempt): Promise<ort.InferenceSession> {
    // Read again on a fallback (from the cache) rather than holding 69 MB for the whole visit.
    const [graph, weights] = await Promise.all([
      fetch(new URL(`nafnet64.${a.precision}.onnx`, models)).then((r) => {
        if (!r.ok) throw new Error(`Could not download the model (${r.status})`);
        return r.arrayBuffer();
      }),
      fetchWeights(models, manifest, (fraction) => onPhase({ phase: 'download', fraction })),
    ]);
    onPhase({ phase: 'prepare', fraction: 0 });
    return ort.InferenceSession.create(new Uint8Array(graph), {
      executionProviders: [a.backend],
      externalData: [{ path: 'weights.bin', data: expandWeights(weights, manifest, a.precision) }],
    });
  }

  async function infer(session: ort.InferenceSession, a: Attempt, input: Float32Array, size: number): Promise<Float32Array> {
    const half = a.precision === 'fp16';
    const data = half ? new Float16Array(input) : input;
    const tensor = new ort.Tensor(half ? 'float16' : 'float32', data as Float32Array, [1, 3, size, size]);
    const { output } = await session.run({ input: tensor });
    const values = (await output!.getData()) as Float32Array;
    output!.dispose();
    if (!allFinite(values)) throw new Error('The network returned values that are not numbers');
    return values;
  }

  let session: ort.InferenceSession | null = null;
  /** Opens the next backend that starts, or rethrows the last failure. */
  async function start(): Promise<ort.InferenceSession> {
    for (;;) {
      try {
        return await open(current);
      } catch (e) {
        const next = queue.shift();
        // A failed download will not go better on another backend.
        if (!next || (e instanceof Error && /download|damaged|fetch/i.test(e.message))) throw e;
        console.warn(`${current.backend} ${current.precision} did not start, trying the next backend`, e);
        current = next;
      }
    }
  }
  session = await start();
  const tile = current.tile;

  return {
    tile,
    get backend() {
      return current.backend;
    },
    model: `NAFNet-64 UniMotionDeblur ${manifest.id}`,
    async run(input, size) {
      for (;;) {
        try {
          session ??= await start();
          return await infer(session, current, input, size);
        } catch (e) {
          const next = queue.shift();
          if (!next) throw e;
          console.warn(`${current.backend} ${current.precision} failed, trying the next backend`, e);
          void session?.release().catch(() => {});
          session = null;
          current = next;
        }
      }
    },
  };
}
