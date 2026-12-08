// Runs the engine host in a Node worker thread (for scripts/bench-engine.ts).
import { parentPort } from 'node:worker_threads';
import { serveEngine } from '../src/worker/host';
import type { Port } from '../src/worker/protocol';

const port: Port = { postMessage: (m, t) => parentPort!.postMessage(m, t as never), onmessage: null };
parentPort!.on('message', (data) => port.onmessage?.({ data } as MessageEvent));
serveEngine(port);
