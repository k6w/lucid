import type { AppContext, FeatureMount } from '../../app/context';
import type { Rect } from '../../engine/types';
import {
  HANDLES, MIN_SIZE, clampRect, handlePoint, hitTest, moveRect, normalise, resizeRect,
  type Handle, type Hit, type Point,
} from './geometry';
import './region.css';

const CURSORS: Record<Hit, string> = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', move: 'move',
};
const FIELDS = [['x', 'X'], ['y', 'Y'], ['width', 'Width'], ['height', 'Height']] as const;

/** Keys that belong to the focused control, not to the region. */
const ownsArrows = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest('input, select, textarea, [contenteditable], [role=slider], [role=separator]');
const isTextEntry = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest('input:not([type=range],[type=checkbox],[type=radio],[type=button],[type=file]), textarea, [contenteditable]');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.append(e);
  return e;
}

type Drag =
  | { kind: 'draw'; anchor: Point; moved: boolean }
  | { kind: 'move'; grab: Point; start: Rect }
  | { kind: 'resize'; handle: Handle; start: Rect };

export const mount: FeatureMount = (app: AppContext) => {
  const { overlay } = app.viewer;
  let active = false;
  let draft: Rect | null = null;
  let drag: Drag | null = null;

  const bounds = () => {
    const img = app.getImage();
    return img ? { width: img.pixels.width, height: img.pixels.height } : null;
  };

  /* ── toolbar ── */
  const toggle = el('button', 'sb flat rg-tool', app.slots.toolbar);
  toggle.type = 'button';
  toggle.textContent = 'Region';
  toggle.title = 'Select a region to deblur (R)';
  toggle.setAttribute('aria-pressed', 'false');
  toggle.disabled = true;

  /* ── panel ── */
  const block = el('div', 'blk rg-block', app.slots.panel);
  const head = el('div', 'mono', block);
  el('span', undefined, head).textContent = 'Region';
  const clear = el('button', 'sb flat rg-clear', head);
  clear.type = 'button';
  clear.textContent = 'Clear';
  const hint = el('p', 'rg-hint', block);
  const grid = el('div', 'rg-fields', block);
  const inputs = {} as Record<(typeof FIELDS)[number][0], HTMLInputElement>;
  for (const [key, label] of FIELDS) {
    const f = el('div', 'f', grid);
    const l = el('label', undefined, f);
    l.append(label);
    const input = el('input', undefined, l);
    input.type = 'number';
    input.step = '1';
    input.min = '0';
    inputs[key] = input;
    input.addEventListener('change', () => commitFields(key));
    input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
  }

  /* ── overlay ── */
  const root = el('div', 'rg', overlay);
  const layer = el('div', 'rg-layer', root);
  layer.dataset.noPan = '';
  const box = el('div', 'rg-box', root);
  box.hidden = true;
  const handles = new Map<Handle, HTMLElement>();
  for (const h of HANDLES) {
    const n = el('i', 'rg-h', box);
    n.dataset.h = h;
    handles.set(h, n);
  }

  const shown = () => draft ?? app.getRegion();

  function render() {
    const r = shown();
    const img = bounds();
    root.classList.toggle('on', active);
    toggle.disabled = !img;
    toggle.setAttribute('aria-pressed', String(active));
    clear.disabled = !r;
    box.hidden = !r;
    if (r) {
      box.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px`;
      for (const [h, n] of handles) {
        const c = handlePoint({ x: 0, y: 0, width: r.width, height: r.height }, h);
        n.style.cssText = `left:${c.x}px;top:${c.y}px`;
      }
    }
    hint.textContent = !img ? 'Open an image first.' : r ? `Deblurring this ${r.width} × ${r.height} px area only.` : active ? 'Drag on the image to draw a box.' : 'Press R, then drag on the image to deblur just one area.';
    for (const [key] of FIELDS) {
      const input = inputs[key];
      input.disabled = !r;
      if (document.activeElement !== input) input.value = r ? String(r[key]) : '';
    }
    if (img) {
      inputs.x.max = String(img.width - MIN_SIZE); inputs.y.max = String(img.height - MIN_SIZE);
      inputs.width.max = String(img.width); inputs.height.max = String(img.height);
      inputs.width.min = inputs.height.min = String(MIN_SIZE);
    }
  }

  function commit(r: Rect | null) {
    const b = bounds();
    app.setRegion(r && b ? clampRect(r, b) : null);
  }

  function commitFields(edited: (typeof FIELDS)[number][0]) {
    const cur = app.getRegion();
    const b = bounds();
    if (!cur || !b) return;
    const v = Math.round(Number(inputs[edited].value));
    if (!Number.isFinite(v) || inputs[edited].value === '') return render();
    const next = { ...cur, [edited]: v };
    // A size edit keeps the corner and stops at the image edge; a position edit slides the box.
    next.width = Math.min(next.width, b.width - (edited === 'width' ? next.x : 0));
    next.height = Math.min(next.height, b.height - (edited === 'height' ? next.y : 0));
    commit(next);
    render();
  }

  function setActive(on: boolean) {
    active = on && !!bounds();
    if (!active && drag) cancelDrag();
    render();
  }

  /* ── pointer ── */
  const point = (e: PointerEvent) => app.viewer.toImage(e.clientX, e.clientY);
  /** Hit distance in image pixels: a finger needs more room than a mouse. */
  const reach = (e: PointerEvent) => (e.pointerType === 'touch' ? 18 : 8) / app.viewer.scale();
  const inside = (p: Point, b: { width: number; height: number }): Point => ({
    x: Math.min(b.width, Math.max(0, p.x)), y: Math.min(b.height, Math.max(0, p.y)),
  });

  function cancelDrag() {
    drag = null;
    draft = null;
    layer.classList.remove('drag');
  }

  layer.addEventListener('pointerdown', (e) => {
    const b = bounds();
    if (!active || !b || e.button !== 0) return;
    e.preventDefault();
    const p = point(e);
    const cur = app.getRegion();
    const hit = cur ? hitTest(cur, p, reach(e)) : null;
    if (cur && hit === 'move') drag = { kind: 'move', grab: p, start: cur };
    else if (cur && hit && hit !== 'move') drag = { kind: 'resize', handle: hit, start: cur };
    else drag = { kind: 'draw', anchor: inside(p, b), moved: false };
    layer.setPointerCapture(e.pointerId);
    layer.classList.add('drag');
  });

  layer.addEventListener('pointermove', (e) => {
    const b = bounds();
    if (!b) return;
    const p = point(e);
    if (!drag) {
      const cur = app.getRegion();
      const hit = cur ? hitTest(cur, p, reach(e)) : null;
      layer.style.cursor = hit ? CURSORS[hit] : '';
      return;
    }
    if (drag.kind === 'draw') {
      const q = inside(p, b);
      // Ignore jitter from a plain click: under 3 screen pixels is not a drag.
      if (!drag.moved && Math.hypot(q.x - drag.anchor.x, q.y - drag.anchor.y) * app.viewer.scale() < 3) return;
      drag.moved = true;
      draft = normalise(drag.anchor, q);
    } else if (drag.kind === 'move') {
      draft = moveRect(drag.start, Math.round(p.x - drag.grab.x), Math.round(p.y - drag.grab.y), b);
    } else {
      draft = resizeRect(drag.start, drag.handle, p, b);
    }
    render();
  });

  const finish = (e: PointerEvent) => {
    if (!drag) return;
    const d = draft;
    cancelDrag();
    if (layer.hasPointerCapture(e.pointerId)) layer.releasePointerCapture(e.pointerId);
    if (d) commit(d);
    render();
  };
  layer.addEventListener('pointerup', finish);
  layer.addEventListener('pointercancel', () => {
    cancelDrag();
    render();
  });

  /* ── keyboard ── */
  const NUDGE: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  window.addEventListener('keydown', (e) => {
    const b = bounds();
    if (!b || e.ctrlKey || e.metaKey || e.altKey || overlay.getClientRects().length === 0) return;
    // A modal dialog owns the keyboard: its Escape must not also clear the region behind it.
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      if (isTextEntry(e.target)) return;
      if (drag) cancelDrag();
      else if (app.getRegion()) app.setRegion(null);
      else return;
      render();
    } else if ((e.key === 'r' || e.key === 'R') && !e.repeat) {
      if (isTextEntry(e.target)) return;
      setActive(!active);
    } else if (e.key in NUDGE) {
      const cur = app.getRegion();
      if (!cur || ownsArrows(e.target) || drag) return;
      const step = e.shiftKey ? 10 : 1;
      const [dx, dy] = NUDGE[e.key]!;
      e.preventDefault();
      commit(moveRect(cur, dx * step, dy * step, b));
    }
  });

  toggle.addEventListener('click', () => setActive(!active));
  clear.addEventListener('click', () => {
    app.setRegion(null);
    render();
  });

  app.on('region:changed', () => {
    // An outside change (new image, clear) ends any gesture in progress.
    if (!drag) draft = null;
    render();
  });
  const reset = () => {
    cancelDrag();
    app.setRegion(null);
    render();
  };
  app.on('image:loaded', reset);
  app.on('image:cleared', reset);

  render();
};
