import type { RgbaImage } from '../engine/types';
import type { ViewMode } from '../app/state';
import { byId } from './dom';
import { drawToCanvas } from './image-io';
import {
  fitTransform, percentAlong, pinchTransform, PIXELATED_ABOVE, screenToImage, wheelFactor, zoomAt, type Point, type Transform,
} from './viewer-math';
import { shortcutFor } from '../app/shortcuts';

export interface Viewer {
  /** Shows a new original. `url` displays it; width/height are its pixel size. */
  open(url: string, width: number, height: number): void;
  /** Draws the result layer; a smaller image is stretched over the original. */
  setResult(image: RgbaImage): void;
  /** Sweeps the divider in from the right, uncovering a first result. */
  reveal(): void;
  setMode(mode: ViewMode): void;
  fit(): void;
  actualSize(): void;
  toImage(clientX: number, clientY: number): { x: number; y: number };
  scale(): number;
  overlay: HTMLElement;
}

export const isTextEntry = (t: EventTarget | null) =>
  t instanceof HTMLTextAreaElement ||
  (t instanceof HTMLElement && t.isContentEditable) ||
  (t instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button', 'file'].includes(t.type));

/** Space activates these itself, so the hold-for-original shortcut must leave them alone. */
const ownsSpace = (t: EventTarget | null) =>
  isTextEntry(t) ||
  (t instanceof Element && !!t.closest('button, a[href], input, select, textarea, summary, [role=separator], [role=slider], [role=button], [role=checkbox], [role=switch], [role=radio]'));

/**
 * Zoomable, pannable stage with the original under the result and a compare divider.
 * Keys (studio only): hold Space for the original, F to fit, 1 for actual pixels. Double-click fits.
 * Touch: one finger pans, two fingers pinch-zoom and pan together.
 */
export function createViewer(active: () => boolean): Viewer {
  const view = byId('view'), stage = byId('stage'), before = byId('before', HTMLImageElement);
  const after = byId('after', HTMLCanvasElement), divider = byId('divider'), overlay = byId('overlay');
  const zoomLabel = byId('hZoom');
  let t: Transform = { scale: 1, tx: 0, ty: 0 };
  let w = 0, h = 0;
  let mode: ViewMode = 'split';
  let held: ViewMode | null = null;
  let divPct = 50;
  /** The user zoomed or panned; resizes then keep their view instead of refitting. */
  let adjusted = false;

  const apply = () => {
    stage.style.transform = `translate(${t.tx}px,${t.ty}px) scale(${t.scale})`;
    stage.style.setProperty('--inv', String(1 / t.scale));
    stage.classList.toggle('px', t.scale > PIXELATED_ABOVE);
    zoomLabel.textContent = w ? `${Math.round(t.scale * 100)}%` : '';
  };
  const viewRect = () => view.getBoundingClientRect();
  const fit = () => {
    if (!w) return;
    const r = viewRect();
    if (!r.width || !r.height) return;
    t = fitTransform(r.width, r.height, w, h);
    adjusted = false;
    apply();
  };
  const zoomAround = (factor: number, cx: number, cy: number) => {
    t = zoomAt(t, factor, cx, cy);
    adjusted = true;
    apply();
  };
  const actualSize = () => {
    const r = viewRect();
    zoomAround(1 / t.scale, r.width / 2, r.height / 2);
  };
  const setDivider = (pct: number) => {
    divPct = pct;
    stage.style.setProperty('--p', `${pct}%`);
    divider.setAttribute('aria-valuenow', String(Math.round(pct)));
    divider.setAttribute('aria-valuetext', `${Math.round(pct)}% original, ${100 - Math.round(pct)}% result`);
  };

  let sweep = 0;
  const reveal = () => {
    cancelAnimationFrame(sweep);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setDivider(50);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / 1100));
      setDivider(100 - 50 * (1 - (1 - k) ** 4));
      if (k < 1) sweep = requestAnimationFrame(step);
    };
    setDivider(100);
    sweep = requestAnimationFrame(step);
  };

  view.addEventListener('wheel', (e) => {
    if (!w) return;
    e.preventDefault();
    const r = viewRect();
    zoomAround(wheelFactor(e.deltaY), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  // Every pointer on the view, in view coordinates. One pointer pans; two pinch.
  const pointers = new Map<number, Point>();
  let pan: { x: number; y: number; tx: number; ty: number } | null = null;
  const local = (e: PointerEvent): Point => {
    const r = viewRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const startPan = () => {
    const [p] = [...pointers.values()];
    pan = p ? { x: p.x, y: p.y, tx: t.tx, ty: t.ty } : null;
  };
  view.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    if (!w || (e.pointerType === 'mouse' && e.button !== 0) || target === divider || target.closest('button, a, input, [data-no-pan]')) return;
    // A region drag owns its pointer; a second finger on top of it should not start a pinch.
    if (pointers.size >= 2) return;
    pointers.set(e.pointerId, local(e));
    try {
      view.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone (or synthetic); the gesture still works without capture.
    }
    view.classList.add('pan');
    if (pointers.size === 1) startPan();
    else pan = null;
  });
  view.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const next = local(e);
    if (pointers.size === 2) {
      const [idA, idB] = [...pointers.keys()];
      const a0 = pointers.get(idA!)!, b0 = pointers.get(idB!)!;
      pointers.set(e.pointerId, next);
      const a1 = pointers.get(idA!)!, b1 = pointers.get(idB!)!;
      t = pinchTransform(t, a0, b0, a1, b1);
      adjusted = true;
      apply();
      return;
    }
    pointers.set(e.pointerId, next);
    if (!pan) return;
    t = { ...t, tx: pan.tx + next.x - pan.x, ty: pan.ty + next.y - pan.y };
    adjusted = true;
    apply();
  });
  const endPointer = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    // Lifting one finger of a pinch carries on as a pan from where the other one is.
    if (pointers.size === 1) startPan();
    else if (!pointers.size) {
      pan = null;
      view.classList.remove('pan');
    }
  };
  view.addEventListener('pointerup', endPointer);
  view.addEventListener('pointercancel', endPointer);
  view.addEventListener('dblclick', (e) => {
    if (!(e.target as Element).closest('#overlay *')) fit();
  });

  let dragDivider = false;
  divider.tabIndex = 0;
  divider.setAttribute('role', 'slider');
  divider.setAttribute('aria-label', 'Compare: original on the left, result on the right');
  divider.setAttribute('aria-orientation', 'horizontal');
  divider.setAttribute('aria-valuemin', '0');
  divider.setAttribute('aria-valuemax', '100');
  divider.addEventListener('pointerdown', (e) => {
    dragDivider = true;
    cancelAnimationFrame(sweep);
    divider.setPointerCapture(e.pointerId);
    e.stopPropagation();
  });
  divider.addEventListener('pointermove', (e) => {
    if (!dragDivider) return;
    const r = stage.getBoundingClientRect();
    setDivider(percentAlong(e.clientX, r.left, r.width));
  });
  divider.addEventListener('pointerup', () => (dragDivider = false));
  divider.addEventListener('pointercancel', () => (dragDivider = false));
  divider.addEventListener('keydown', (e) => {
    cancelAnimationFrame(sweep);
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') setDivider(Math.max(0, divPct - step));
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') setDivider(Math.min(100, divPct + step));
    else if (e.key === 'Home') setDivider(0);
    else if (e.key === 'End') setDivider(100);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  window.addEventListener('keydown', (e) => {
    if (!active() || !w || isTextEntry(e.target)) return;
    const action = shortcutFor(e);
    if (action === 'hold-original') {
      if (ownsSpace(e.target)) return;
      e.preventDefault();
      if (!e.repeat && held == null) {
        held = mode;
        stage.dataset.mode = 'orig';
      }
    } else if (action === 'fit') fit();
    else if (action === 'actual-size') actualSize();
  });
  const release = () => {
    if (held == null) return;
    stage.dataset.mode = mode;
    held = null;
  };
  window.addEventListener('keyup', (e) => e.code === 'Space' && release());
  window.addEventListener('blur', release);

  // Refit when the view changes size (window resize, route switch, filmstrip appearing),
  // unless the user has zoomed or panned since the last fit.
  new ResizeObserver(() => active() && !adjusted && fit()).observe(view);

  return {
    open(url, width, height) {
      w = width;
      h = height;
      stage.style.width = `${w}px`;
      stage.style.height = `${h}px`;
      before.src = url;
      stage.hidden = false;
      cancelAnimationFrame(sweep);
      setDivider(50);
      requestAnimationFrame(fit);
    },
    setResult(image) {
      drawToCanvas(after, image);
    },
    reveal,
    setMode(m) {
      mode = m;
      if (held == null) stage.dataset.mode = m;
      else held = m;
    },
    fit,
    actualSize,
    toImage(clientX, clientY) {
      const r = viewRect();
      return screenToImage(t, clientX - r.left, clientY - r.top);
    },
    scale: () => t.scale,
    overlay,
  };
}
