/** Whole-image neural restoration: region, working scale, tiles, back to the requested size. */
import { cropImage, resizeLanczos, unsharpMask } from '../engine/imageops';
import { fingerprint } from '../engine/pipeline';
import { AUTO_SCALE, type Backend, type DeblurOptions, type DeblurParams, type EnginePhase, type RgbaImage } from '../engine/types';
import { clampRect, throwIfAborted } from '../engine/util';
import { chooseScale } from './scale';
import { runTiled, tileCount, type RunTile } from './tiles';

/** A loaded network. */
export interface TileRunner {
  /** Input side the backend is quickest at. */
  readonly tile: number;
  /** May change if a backend fails part-way and the next one takes over. */
  readonly backend: Backend;
  readonly model: string;
  run: RunTile;
}

export type LoadRunner = (onPhase: (p: EnginePhase) => void, signal?: AbortSignal) => Promise<TileRunner>;

/** Real pixels kept around a region, so its border is restored with context. */
const REGION_CONTEXT = 128;

/** The last measured scale: a preview, the full render after it and a new sharpen value share it. */
let measured: { key: string; scale: number } | null = null;

export async function restoreImage(
  image: RgbaImage,
  params: DeblurParams,
  options: DeblurOptions,
  load: LoadRunner,
  pause: () => Promise<void> = async () => {},
): Promise<RgbaImage> {
  const { signal, onProgress, onPhase, onInfo } = options;
  const check = async () => {
    throwIfAborted(signal);
    await pause();
    throwIfAborted(signal);
  };
  throwIfAborted(signal);
  const runner = await load((p) => onPhase?.(p), signal);
  await check();

  const region = clampRect(options.region ?? { x: 0, y: 0, width: image.width, height: image.height }, image.width, image.height);
  const whole = region.width === image.width && region.height === image.height;
  const m = REGION_CONTEXT;
  const ctx = whole ? region : clampRect({ x: region.x - m, y: region.y - m, width: region.width + 2 * m, height: region.height + 2 * m }, image.width, image.height);
  const src = whole ? image : cropImage(image, ctx);

  let scale = params.scale;
  if (scale === AUTO_SCALE) {
    // Measured on the region itself: the surroundings may move differently.
    const target = whole ? src : cropImage(image, region);
    const key = `${target.width}x${target.height}:${fingerprint(target.data)}`;
    if (measured?.key !== key) {
      onPhase?.({ phase: 'measure', fraction: 0 });
      measured = {
        key,
        scale: await chooseScale(target, runner.tile, runner.run, async (fraction) => {
          onPhase?.({ phase: 'measure', fraction });
          await check();
        }),
      };
    }
    scale = measured.scale;
  }

  // `fit` is the size of the output; the network works at the smaller of the two scales.
  const longest = Math.max(region.width, region.height);
  const fit = options.maxSide && longest > options.maxSide ? options.maxSide / longest : 1;
  const work = Math.min(scale, fit);
  const size = (f: number) => [Math.max(1, Math.round(src.width * f)), Math.max(1, Math.round(src.height * f))] as const;
  const small = work < 1 ? resizeLanczos(src, ...size(work)) : src;

  const total = tileCount(small.width, small.height, runner.tile);
  let done = 0;
  onPhase?.({ phase: 'restore', fraction: 0 });
  let out = await runTiled(small, runner.tile, runner.run, async () => {
    done++;
    onProgress?.(done / total);
    onPhase?.({ phase: 'restore', fraction: done / total });
    await check();
  });

  if (work < fit) out = resizeLanczos(out, ...size(fit));
  if (!whole) {
    const at = (v: number) => Math.round(v * fit);
    const x = at(region.x - ctx.x), y = at(region.y - ctx.y);
    out = cropImage(out, {
      x, y,
      width: Math.max(1, Math.min(out.width - x, at(region.width))),
      height: Math.max(1, Math.min(out.height - y, at(region.height))),
    });
  }
  if (params.sharpen > 0) out = unsharpMask(out, 1.4, Math.trunc(params.sharpen), 2);
  onInfo?.({ scale, backend: runner.backend, model: runner.model });
  return out;
}
