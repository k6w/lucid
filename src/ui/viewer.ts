import type { RgbaImage } from '../engine/types';
import type { ViewMode } from '../app/state';
import { byId } from './dom';
import { drawToCanvas } from './image-io';
import {
  fitTransform, percentAlong, PIXELATED_ABOVE, screenToImage, wheelFactor, zoomAt, type Transform,
} from './viewer-math';

export interface Viewer {
  /** Shows a new original. `url` displays it; width/height are its pixel size. */
  open(url: string, width: number, height: number): void;
  /** Draws the result layer; a smaller image is stretched over the original. */
  setResult(image: RgbaImage): void;
  setMode(mode: ViewMode): void;
  fit(): void;
  actualSize(): void;
  toImage(clientX: number, clientY: number): { x: number; y: number };
  scale(): number;
  overlay: HTMLElement;
}

const isTextEntry = (t: EventTarget | null) =>
  t instanceof HTMLTextAreaElement ||
  (t instanceof HTMLElement && t.isContentEditable) ||
  (t instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button', 'file'].includes(t.type));

/** Space activates these itself, so the hold-for-original shortcut must leave them alone. */
const ownsSpace = (t: EventTarget | null) =>
  isTextEntry(t) ||
  (t instanceof Element && !!t.closest('button, a[href], input, select, textarea, summary, [role=separator], [role=slider], [role=button], [role=checkbox], [role=switch]'));

/**
 * Zoomable, pannable stage with the original under the result and a compare divider.
 * Keys (studio only): hold Space for the original, F to fit, 1 for actual pixels. Double-click fits.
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
  };

  view.addEventListener('wheel', (e) => {
    if (!w) return;
    e.preventDefault();
    const r = viewRect();
    zoomAround(wheelFactor(e.deltaY), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });

  let pan: { x: number; y: number; tx: number; ty: number } | null = null;
  view.addEventListener('pointerdown', (e) => {
    const target = e.target as Element;
    if (!w || e.button !== 0 || target === divider || target.closest('button, a, input, [data-no-pan]')) return;
    pan = { x: e.clientX, y: e.clientY, tx: t.tx, ty: t.ty };
    view.setPointerCapture(e.pointerId);
    view.classList.add('pan');
  });
  view.addEventListener('pointermove', (e) => {
    if (!pan) return;
    t = { ...t, tx: pan.tx + e.clientX - pan.x, ty: pan.ty + e.clientY - pan.y };
    adjusted = true;
    apply();
  });
  const endPan = () => {
    pan = null;
    view.classList.remove('pan');
  };
  view.addEventListener('pointerup', endPan);
  view.addEventListener('pointercancel', endPan);
  view.addEventListener('dblclick', (e) => {
    if (!(e.target as Element).closest('#overlay *')) fit();
  });

  let dragDivider = false;
  divider.tabIndex = 0;
  divider.setAttribute('aria-valuemin', '0');
  divider.setAttribute('aria-valuemax', '100');
  divider.addEventListener('pointerdown', (e) => {
    dragDivider = true;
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
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') setDivider(Math.max(0, divPct - step));
    else if (e.key === 'ArrowRight') setDivider(Math.min(100, divPct + step));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  window.addEventListener('keydown', (e) => {
    if (!active() || !w || isTextEntry(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') {
      if (ownsSpace(e.target)) return;
      e.preventDefault();
      if (!e.repeat && held == null) {
        held = mode;
        stage.dataset.mode = 'orig';
      }
    } else if (e.key === 'f' || e.key === 'F') fit();
    else if (e.key === '1') actualSize();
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
      setDivider(50);
      requestAnimationFrame(fit);
    },
    setResult(image) {
      drawToCanvas(after, image);
    },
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
