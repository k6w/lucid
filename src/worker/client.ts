import type { Engine, RgbaImage } from '../engine/types';

const copy = (image: RgbaImage): RgbaImage => ({ width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) });

/**
 * PLACEHOLDER: returns images unchanged so the app shell can be built before the real engine lands.
 * The engine task replaces this with a Web Worker client.
 */
export function createEngine(): Engine {
  return {
    deblur: async (image) => copy(image),
    blur: async (image) => copy(image),
    estimate: async () => ({ kind: 'motion', size: 15, angle: 0, confidence: 0 }),
    dispose: () => {},
  };
}
