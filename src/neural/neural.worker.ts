/** Worker entry for the neural engine. Separate from the classical one so its runtime loads only when needed. */
import type { Port } from '../worker/protocol';
import { serveEngine } from '../worker/host';
import type { EnginePhase } from '../engine/types';
import { abortError } from '../engine/util';
import { restoreImage, type LoadRunner, type TileRunner } from './restore';
import { createRunner } from './runner';

let runner: Promise<TileRunner> | null = null;
/** Whoever is waiting now hears about the download, even if an earlier, cancelled request began it. */
let listener: (p: EnginePhase) => void = () => {};

/**
 * Loads the network once and shares it. Cancelling a request stops its wait, not the download.
 * A failed load is tried again on the next request.
 */
const loader = (base: string): LoadRunner => (onPhase, signal) => {
  listener = onPhase;
  runner ??= createRunner(base, (p) => listener(p)).catch((e) => {
    runner = null;
    throw e;
  });
  const shared = runner;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    shared.then(resolve, reject).finally(() => signal?.removeEventListener('abort', onAbort));
  });
};

serveEngine(self as unknown as Port, (image, params, options, base, pause) => restoreImage(image, params, options, loader(base), pause));
