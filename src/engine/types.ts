/**
 * Shared engine contract. Everything in the engine works on plain typed arrays so it
 * runs unchanged in a Web Worker and in Node (tests).
 */

export type BlurKind = 'motion' | 'gaussian';
export type Method = 'wiener' | 'rl' | 'tikhonov';

/** The blur model. `size` is the motion length in px, or sigma in px for gaussian. `angle` in degrees, counter-clockwise, -90..90. */
export interface Kernel {
  kind: BlurKind;
  size: number;
  angle: number;
}

export interface DeblurParams extends Kernel {
  method: Method;
  /** Wiener K / Tikhonov lambda. Ignored by Richardson-Lucy. */
  strength: number;
  /** Richardson-Lucy iterations. */
  iterations: number;
  /** Unsharp-mask amount in percent applied after deconvolution, 0 = off. */
  sharpen: number;
}

export interface Estimate extends Kernel {
  /** 0..1, how strongly the image supports this kernel. */
  confidence: number;
}

/** Integer pixel rectangle in image coordinates. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** RGBA pixels, row-major, 4 bytes per pixel. Structurally compatible with DOM ImageData. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface DeblurOptions {
  /** Process only this region (at full resolution); the result has the region's size. */
  region?: Rect;
  /** Downscale so the longer side is at most this many px before processing; kernel size scales with it. */
  maxSide?: number;
  signal?: AbortSignal;
  /** Called with 0..1 as work proceeds. */
  onProgress?: (fraction: number) => void;
}

export interface EstimateOptions {
  region?: Rect;
  signal?: AbortSignal;
}

/**
 * What the UI and features talk to. Implemented by the worker client (src/worker/client.ts);
 * the pure functions behind it live in src/engine.
 */
export interface Engine {
  deblur(image: RgbaImage, params: DeblurParams, options?: DeblurOptions): Promise<RgbaImage>;
  /** Applies a kernel (plus optional gaussian noise, std-dev in 0..1 units) to make a test image. */
  blur(image: RgbaImage, kernel: Kernel, noise?: number): Promise<RgbaImage>;
  estimate(image: RgbaImage, options?: EstimateOptions): Promise<Estimate>;
  dispose(): void;
}

export const DEFAULT_PARAMS: DeblurParams = {
  kind: 'motion',
  size: 15,
  angle: 0,
  method: 'wiener',
  strength: 0.01,
  iterations: 30,
  sharpen: 0,
};
