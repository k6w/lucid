/**
 * Worker side of the engine: runs requests one at a time and reports progress. A worker is
 * single-threaded, so to let a 'cancel' message in, long jobs yield to the event loop between
 * units of work (channels, RL iterations) at most every YIELD_MS; the cancelled job then
 * throws AbortError at its next check and the queue moves on.
 */
import { estimateBlur } from '../engine/estimate';
import { blurImage, deblurImage } from '../engine/pipeline';
import type { DeblurOptions, DeblurParams, RgbaImage } from '../engine/types';
import type { Port, Request, Response } from './protocol';

const YIELD_MS = 15;

/** Resolves on a fresh macrotask (after pending messages are dispatched). */
function nextTask(): Promise<void> {
  if (typeof MessageChannel === 'undefined') return new Promise((r) => setTimeout(r, 0));
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

interface Job {
  req: Exclude<Request, { op: 'cancel' }>;
  ac: AbortController;
}

/** The neural engine, supplied by its own worker so the classical one stays small. */
export type Restore = (image: RgbaImage, params: DeblurParams, options: DeblurOptions, base: string, pause: () => Promise<void>) => Promise<RgbaImage>;

export function serveEngine(port: Port, restore?: Restore): void {
  const queue: Job[] = [];
  let running: Job | null = null;
  const send = (msg: Response, transfer: Transferable[] = []) => port.postMessage(msg, transfer);

  let lastYield = 0;
  const pause = async () => {
    const now = performance.now();
    if (now - lastYield < YIELD_MS) return;
    await nextTask();
    lastYield = performance.now();
  };

  async function run(job: Job): Promise<void> {
    const { req, ac } = job;
    const signal = ac.signal;
    try {
      if (req.op === 'deblur') {
        const options: DeblurOptions = {
          ...req.options,
          signal,
          onProgress: (fraction) => send({ id: req.id, type: 'progress', fraction }),
          onPhase: (phase) => send({ id: req.id, type: 'phase', phase }),
          onInfo: (info) => send({ id: req.id, type: 'info', info }),
        };
        const image =
          restore && req.params.method === 'neural'
            ? await restore(req.image, req.params, options, req.base ?? '', pause)
            : await deblurImage(req.image, req.params, options, { pause, channels: req.channels });
        send({ id: req.id, type: 'image', image }, [image.data.buffer as ArrayBuffer]);
      } else if (req.op === 'blur') {
        const image = blurImage(req.image, req.kernel, req.noise, 0, signal);
        send({ id: req.id, type: 'image', image }, [image.data.buffer as ArrayBuffer]);
      } else {
        send({ id: req.id, type: 'estimate', estimate: estimateBlur(req.image, { ...req.options, signal }) });
      }
    } catch (err) {
      const e = err as Error;
      send({ id: req.id, type: 'error', name: e?.name ?? 'Error', message: e?.message ?? String(err) });
    }
  }

  async function pump(): Promise<void> {
    if (running) return;
    while (queue.length) {
      running = queue.shift()!;
      lastYield = performance.now();
      await run(running);
      running = null;
    }
  }

  port.onmessage = (event: MessageEvent) => {
    const req = event.data as Request;
    if (req.op === 'cancel') {
      if (running?.req.id === req.id) running.ac.abort();
      const i = queue.findIndex((j) => j.req.id === req.id);
      if (i >= 0) queue.splice(i, 1);
      return;
    }
    queue.push({ req, ac: new AbortController() });
    void pump();
  };
}
