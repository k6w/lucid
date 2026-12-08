/**
 * Times the engine in Node on public/samples/police.jpg (decoded to raw RGB by Python, since
 * Node has no JPEG decoder):
 *   python -I -c "from PIL import Image; import numpy as np; np.asarray(Image.open('public/samples/police.jpg').convert('RGB')).tofile('police.rgb')"
 *   npx tsx scripts/bench-engine.ts police.rgb 1920 1227
 */
import { readFileSync } from 'node:fs';
import { deblurImage } from '../src/engine/pipeline';
import { DEFAULT_PARAMS, type DeblurParams, type RgbaImage } from '../src/engine/types';

const [file, w, h] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4])];
const rgb = readFileSync(file);
const image: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
for (let i = 0; i < w * h; i++) {
  image.data[i * 4] = rgb[i * 3]!;
  image.data[i * 4 + 1] = rgb[i * 3 + 1]!;
  image.data[i * 4 + 2] = rgb[i * 3 + 2]!;
  image.data[i * 4 + 3] = 255;
}

async function time(label: string, params: DeblurParams, maxSide: number, channels?: number[], runs = 3) {
  const times: number[] = [];
  for (let r = 0; r < runs; r++) {
    const t = performance.now();
    await deblurImage(image, params, { maxSide }, { channels });
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(`${label.padEnd(44)} median ${times[runs >> 1]!.toFixed(0).padStart(6)} ms  (min ${times[0]!.toFixed(0)})`);
}

const wiener = { ...DEFAULT_PARAMS, size: 15, angle: 20 };
const rl = { ...wiener, method: 'rl' as const, iterations: 30 };
await time('warm-up', wiener, 640, undefined, 2);
await time('Wiener 640 px', wiener, 640, undefined, 7);
await time('Tikhonov 640 px', { ...wiener, method: 'tikhonov' }, 640, undefined, 7);
await time('Wiener 1920 px', wiener, 1920, undefined, 5);
await time('Wiener 1920 px + sharpen 80', { ...wiener, sharpen: 80 }, 1920, undefined, 3);
await time('RL 30 it 640 px', rl, 640, undefined, 3);
await time('RL 30 it 1920 px (one thread, 3 channels)', rl, 1920, undefined, 1);
await time('RL 30 it 1920 px (one channel = 1 worker lane)', rl, 1920, [0], 1);

// The shipped configuration: the worker client with up to 3 lanes (one per channel), here on
// Node worker threads instead of Web Workers.
const { Worker } = await import('node:worker_threads');
const { createEngineWith } = await import('../src/worker/client');
const engine = createEngineWith(() => {
  const w = new Worker(new URL('./node-engine-host.ts', import.meta.url), { execArgv: process.execArgv });
  const like = {
    postMessage: (m: unknown, t?: Transferable[]) => w.postMessage(m, t as never),
    onmessage: null as ((e: MessageEvent) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    terminate: () => void w.terminate(),
  };
  w.on('message', (data) => like.onmessage?.({ data } as MessageEvent));
  w.on('error', (err) => like.onerror?.({ message: String(err) } as ErrorEvent));
  return like;
}, { maxWorkers: 3 });
async function timeEngine(label: string, params: DeblurParams, maxSide: number, runs: number) {
  const times: number[] = [];
  for (let r = 0; r < runs; r++) {
    const t = performance.now();
    await engine.deblur(image, params, { maxSide });
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(`${label.padEnd(44)} median ${times[runs >> 1]!.toFixed(0).padStart(6)} ms  (min ${times[0]!.toFixed(0)})`);
}
await timeEngine('client warm-up', wiener, 640, 2);
await timeEngine('client Wiener 640 px (cached downscale)', wiener, 640, 7);
await timeEngine('client Wiener 1920 px (3 lanes)', wiener, 1920, 5);
await timeEngine('client RL 30 it 640 px (3 lanes)', rl, 640, 3);
await timeEngine('client RL 30 it 1920 px (3 lanes)', rl, 1920, 2);
engine.dispose();
