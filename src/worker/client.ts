/**
 * The Engine the app uses: a small pool of module workers running src/engine.
 *
 * - Every call copies the input pixels once and transfers the copy (the caller's buffer stays
 *   usable); results are transferred back.
 * - Aborting rejects the promise at once with an AbortError and tells the worker to drop the
 *   job; the worker notices between units of work (a channel or an RL iteration), so a newer
 *   request starts within one unit.
 * - Large deblurs are split by colour channel across up to three workers (the channels are
 *   independent all the way through, sharpening included) and merged here.
 */
import type { DeblurOptions, DeblurParams, Engine, Estimate, EstimateOptions, Kernel, RgbaImage } from '../engine/types';
import { createLocalEngine } from '../engine';
import type { Port, Request, Response } from './protocol';

export interface WorkerLike extends Port {
  terminate(): void;
  onerror: ((event: ErrorEvent) => void) | null;
}

export interface EngineClientOptions {
  /** Most workers to run at once (default: up to 3, leaving a core for the page). */
  maxWorkers?: number;
  /** Work (pixels x passes) above which a deblur is split across workers. */
  splitThreshold?: number;
  /** Creates the neural engine's worker; it is started on the first neural request. */
  spawnNeural?: () => WorkerLike;
  /** Site root sent to the neural worker, which loads its model from there. */
  base?: string;
}

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;
type Body = Distribute<Exclude<Request, { op: 'cancel' }>>;

interface Pending {
  resolve: (r: Response) => void;
  reject: (e: unknown) => void;
  onProgress?: (fraction: number) => void;
  onPhase?: DeblurOptions['onPhase'];
  onInfo?: DeblurOptions['onInfo'];
  worker: WorkerLike;
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function copyImage(image: RgbaImage): RgbaImage {
  return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
}

function defaultWorkers(): number {
  const hc = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(3, hc - 1));
}

/** Engine over any worker-like transport; `spawn` creates one worker. */
export function createEngineWith(spawn: () => WorkerLike, opts: EngineClientOptions = {}): Engine {
  const maxWorkers = Math.max(1, opts.maxWorkers ?? defaultWorkers());
  const splitThreshold = opts.splitThreshold ?? 1_500_000;
  /** The slot after the classical workers belongs to the neural engine. */
  const NEURAL = maxWorkers;
  const workers: (WorkerLike | null)[] = Array.from({ length: maxWorkers + 1 }, () => null);
  const pending = new Map<number, Pending>();
  let nextId = 1;
  let disposed = false;

  function failWorker(worker: WorkerLike, err: unknown): void {
    for (const [id, p] of pending) {
      if (p.worker === worker) {
        pending.delete(id);
        p.reject(err);
      }
    }
    worker.terminate();
    const i = workers.indexOf(worker);
    if (i >= 0) workers[i] = null;
  }

  function worker(i: number): WorkerLike {
    let w = workers[i];
    if (w) return w;
    if (i === NEURAL && !opts.spawnNeural) throw new Error('The neural engine needs Web Workers, which this browser does not offer');
    const created = i === NEURAL ? opts.spawnNeural!() : spawn();
    created.onmessage = (event: MessageEvent) => {
      const msg = event.data as Response;
      const p = pending.get(msg.id);
      if (!p) return; // cancelled or finished
      if (msg.type === 'progress') {
        p.onProgress?.(msg.fraction);
        return;
      }
      if (msg.type === 'phase') return p.onPhase?.(msg.phase);
      if (msg.type === 'info') return p.onInfo?.(msg.info);
      pending.delete(msg.id);
      p.resolve(msg);
    };
    created.onerror = (event: ErrorEvent) => {
      event.preventDefault?.();
      failWorker(created, new Error(`engine worker failed: ${event.message ?? 'unknown error'}`));
    };
    w = workers[i] = created;
    return w;
  }

  async function request(i: number, body: Body, { signal, onProgress, onPhase, onInfo }: DeblurOptions = {}): Promise<Response> {
    if (disposed) throw new Error('engine disposed');
    if (signal?.aborted) throw abortError();
    const w = worker(i);
    const id = nextId++;
    return new Promise<Response>((resolve, reject) => {
      const onAbort = () => {
        if (!pending.delete(id)) return;
        w.postMessage({ id, op: 'cancel' } satisfies Request);
        reject(abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      const done = <T>(f: (v: T) => void) => (v: T) => {
        signal?.removeEventListener('abort', onAbort);
        f(v);
      };
      pending.set(id, { resolve: done(resolve), reject: done(reject), onProgress, onPhase, onInfo, worker: w });
      const msg = { ...body, id } as Request;
      const transfer = 'image' in body ? [body.image.data.buffer as ArrayBuffer] : [];
      w.postMessage(msg, transfer);
    });
  }

  function unwrapImage(r: Response): RgbaImage {
    if (r.type === 'image') return r.image;
    throw toError(r);
  }

  function toError(r: Response): Error {
    if (r.type !== 'error') return new Error(`unexpected engine response ${r.type}`);
    if (r.name === 'AbortError') return abortError();
    const e = r.name === 'RangeError' ? new RangeError(r.message) : new Error(r.message);
    if (e.name !== r.name) e.name = r.name;
    return e;
  }

  /** Rough work estimate deciding whether channel splitting pays for the extra copies. */
  function work(image: RgbaImage, params: DeblurParams, options: DeblurOptions): number {
    let w = options.region?.width ?? image.width;
    let h = options.region?.height ?? image.height;
    const longest = Math.max(w, h);
    if (options.maxSide && longest > options.maxSide) {
      w *= options.maxSide / longest;
      h *= options.maxSide / longest;
    }
    return w * h * (params.method === 'rl' ? 2 * Math.max(1, params.iterations) : 1);
  }

  return {
    async deblur(image, params, options = {}) {
      const { signal, onProgress, region, maxSide } = options;
      if (params.method === 'neural') {
        return unwrapImage(
          await request(NEURAL, { op: 'deblur', image: copyImage(image), params: { ...params }, options: { region, maxSide }, base: opts.base }, options),
        );
      }
      const lanes = work(image, params, options) >= splitThreshold ? Math.min(3, maxWorkers) : 1;
      const groups: number[][] = lanes === 1 ? [[0, 1, 2]] : lanes === 2 ? [[0, 1], [2]] : [[0], [1], [2]];
      const fractions = groups.map(() => 0);
      const report = (lane: number) => (f: number) => {
        fractions[lane] = f;
        onProgress?.(fractions.reduce((a, b) => a + b, 0) / fractions.length);
      };
      // one controller so a failure in one lane cancels the others
      const ac = new AbortController();
      const onAbort = () => ac.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) ac.abort();
      try {
        const parts = await Promise.all(
          groups.map((channels, lane) =>
            request(
              lane,
              { op: 'deblur', image: copyImage(image), params: { ...params }, options: { region, maxSide }, channels: lanes === 1 ? undefined : channels },
              { signal: ac.signal, onProgress: report(lane) },
            )
              .then(unwrapImage)
              .catch((e) => {
                ac.abort();
                throw e;
              }),
          ),
        );
        if (signal?.aborted) throw abortError();
        const out = parts[0]!;
        for (let lane = 1; lane < parts.length; lane++) {
          const src = parts[lane]!.data;
          for (const c of groups[lane]!) for (let i = c; i < out.data.length; i += 4) out.data[i] = src[i]!;
        }
        return out;
      } catch (e) {
        throw signal?.aborted ? abortError() : e;
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },

    async blur(image: RgbaImage, kernel: Kernel, noise = 0) {
      return unwrapImage(await request(0, { op: 'blur', image: copyImage(image), kernel: { ...kernel }, noise }));
    },

    async estimate(image: RgbaImage, options: EstimateOptions = {}): Promise<Estimate> {
      const r = await request(0, { op: 'estimate', image: copyImage(image), options: { region: options.region } }, { signal: options.signal });
      if (r.type === 'estimate') return r.estimate;
      throw toError(r);
    },

    dispose() {
      disposed = true;
      for (const w of workers) if (w) failWorker(w, new Error('engine disposed'));
    },
  };
}

/** The app's engine: module workers running src/engine/ (in-thread if Workers are unavailable). */
export function createEngine(opts?: EngineClientOptions): Engine {
  if (typeof Worker === 'undefined') return createLocalEngine();
  return createEngineWith(
    () => new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
    {
      spawnNeural: () => new Worker(new URL('../neural/neural.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
      base: new URL('./', document.baseURI).href,
      ...opts,
    },
  );
}
