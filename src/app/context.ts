import type { DeblurParams, Engine, NeuralInfo, Rect, RgbaImage } from '../engine/types';

/** The image currently open in the studio. */
export interface LoadedImage {
  name: string;
  /** The original file bytes, kept for hashing and re-export. */
  file: Blob;
  pixels: RgbaImage;
}

/** One finished full-quality render. */
export interface RenderRecord {
  id: string;
  params: DeblurParams;
  region: Rect | null;
  result: RgbaImage;
  /** How the neural engine ran; absent for the classical solvers. */
  neural?: NeuralInfo;
  /** Milliseconds the engine took. */
  elapsedMs: number;
  /** ISO timestamp. */
  createdAt: string;
}

export interface AppEvents {
  'image:loaded': LoadedImage;
  'image:cleared': undefined;
  'params:changed': DeblurParams;
  'region:changed': Rect | null;
  'render:done': RenderRecord;
}

/**
 * Handed to every feature module's `mount`. Features must go through this and never reach
 * into other modules' DOM or state.
 */
export interface AppContext {
  engine: Engine;
  getImage(): LoadedImage | null;
  getParams(): DeblurParams;
  setParams(patch: Partial<DeblurParams>, source?: string): void;
  /** Region of interest in image pixels, or null for the whole frame. */
  getRegion(): Rect | null;
  setRegion(region: Rect | null): void;
  getHistory(): readonly RenderRecord[];
  /** Opens an image in the studio as the new input. */
  openImage(file: Blob, name: string): Promise<void>;
  on<K extends keyof AppEvents>(event: K, handler: (payload: AppEvents[K]) => void): () => void;
  toast(message: string, kind?: 'info' | 'error'): void;
  viewer: {
    /** Absolutely positioned layer over the image, in image pixel coordinates (scales with zoom). */
    overlay: HTMLElement;
    /** Converts a pointer position (clientX/Y) to image pixel coordinates. */
    toImage(clientX: number, clientY: number): { x: number; y: number };
    /** Current zoom factor (screen px per image px). */
    scale(): number;
  };
  /** Named containers a feature may render its controls into. */
  slots: {
    /** Toolbar above the canvas, right-hand group. */
    toolbar: HTMLElement;
    /** Left panel, below the engine controls. */
    panel: HTMLElement;
  };
}

/** Every folder in src/features exports this from its index.ts. */
export type FeatureMount = (app: AppContext) => void;
