/**
 * Shared engine contract. Everything in the engine works on plain typed arrays so it
 * runs unchanged in a Web Worker and in Node (tests).
 */

export type BlurKind = 'motion' | 'gaussian';
/** 'neural' handles any motion blur and ignores the kernel; the others invert the one kernel they are given. */
export type Method = 'neural' | 'wiener' | 'rl' | 'tikhonov';
export type ClassicMethod = Exclude<Method, 'neural'>;

/**
 * Working scales for the neural engine. The network undoes smears up to roughly 30 px, so longer
 * ones are restored on a reduced copy. 0 means "measure and choose".
 */
export const NEURAL_SCALES = [1, 0.7, 0.5, 0.35] as const;
export const AUTO_SCALE = 0;

/** The blur model. `size` is the motion length in px, or sigma in px for gaussian. `angle` in degrees, counter-clockwise, -90..90. */
export interface Kernel {
  kind: BlurKind;
  size: number;
  angle: number;
}

export interface DeblurParams extends Kernel {
  method: Method;
  /** Neural only: one of NEURAL_SCALES, or AUTO_SCALE. */
  scale: number;
  /** Wiener K / Tikhonov lambda. Ignored by the other methods. */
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

export type Backend = 'webgpu' | 'wasm';

/** What the neural engine actually did, for the readout and the case report. */
export interface NeuralInfo {
  /** Working scale used, relative to the original pixels. */
  scale: number;
  backend: Backend;
  /** Identifies the weights: name and the first 12 hex digits of their hash. */
  model: string;
}

/** Long steps before any pixels are computed. `fraction` is 0..1 within the phase. */
export interface EnginePhase {
  phase: 'download' | 'prepare' | 'measure' | 'restore';
  fraction: number;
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
  /** Neural only: which step is running. */
  onPhase?: (phase: EnginePhase) => void;
  /** Neural only: called once, before the result resolves. */
  onInfo?: (info: NeuralInfo) => void;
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
  method: 'neural',
  scale: AUTO_SCALE,
  strength: 0.01,
  iterations: 30,
  sharpen: 0,
};
