/** Messages between the engine client (main thread) and the engine host (worker). */
import type { DeblurParams, Estimate, Kernel, Rect, RgbaImage } from '../engine/types';

export type Request =
  | {
      id: number;
      op: 'deblur';
      image: RgbaImage;
      params: DeblurParams;
      options: { region?: Rect; maxSide?: number };
      /** RGB channels this worker computes; the others come back as 0. */
      channels?: number[];
    }
  | { id: number; op: 'blur'; image: RgbaImage; kernel: Kernel; noise: number }
  | { id: number; op: 'estimate'; image: RgbaImage; options: { region?: Rect } }
  | { id: number; op: 'cancel' };

export type Response =
  | { id: number; type: 'progress'; fraction: number }
  | { id: number; type: 'image'; image: RgbaImage }
  | { id: number; type: 'estimate'; estimate: Estimate }
  | { id: number; type: 'error'; name: string; message: string };

/** The part of Worker / DedicatedWorkerGlobalScope / MessagePort both sides rely on. */
export interface Port {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
}
