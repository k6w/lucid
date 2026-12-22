/**
 * The engine's public surface: pure functions on RgbaImage (usable in a worker or in Node) and
 * an in-thread Engine for environments without Web Workers.
 */
import { estimateBlur } from './estimate';
import { blurImage, deblurImage } from './pipeline';
import type { Engine } from './types';
import { throwIfAborted } from './util';

export { estimateBlur } from './estimate';
export { blurImage, deblurImage } from './pipeline';
export { makePsf } from './psf';
export type * from './types';
export { AUTO_SCALE, DEFAULT_PARAMS, NEURAL_SCALES } from './types';

/** Engine running on the calling thread (no worker). Blocks while it computes. */
export function createLocalEngine(): Engine {
  return {
    deblur: (image, params, options) => deblurImage(image, params, options),
    blur: async (image, kernel, noise) => blurImage(image, kernel, noise),
    estimate: async (image, options) => {
      throwIfAborted(options?.signal);
      return estimateBlur(image, options);
    },
    dispose: () => {},
  };
}
