/** Messages between the engine client (main thread) and the engine host (worker). */
import type { DeblurParams, EnginePhase, Estimate, Kernel, NeuralInfo, Rect, RgbaImage } from '../engine/types';

export type Request =
  | {
      id: number;
      op: 'deblur';
      image: RgbaImage;
      params: DeblurParams;
      options: { region?: Rect; maxSide?: number };
      /** RGB channels this worker computes; the others come back as 0. */
      channels?: number[];
      /** Site root, where the neural engine finds its model. */
      base?: string;
    }
  | { id: number; op: 'blur'; image: RgbaImage; kernel: Kernel; noise: number }
  | { id: number; op: 'estimate'; image: RgbaImage; options: { region?: Rect } }
  | { id: number; op: 'cancel' };

export type Response =
  | { id: number; type: 'progress'; fraction: number }
  | { id: number; type: 'phase'; phase: EnginePhase }
  | { id: number; type: 'info'; info: NeuralInfo }
  | { id: number; type: 'image'; image: RgbaImage }
  | { id: number; type: 'estimate'; estimate: Estimate }
  | { id: number; type: 'error'; name: string; message: string };

/** The part of Worker / DedicatedWorkerGlobalScope / MessagePort both sides rely on. */
export interface Port {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
}
