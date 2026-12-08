import { percentAlong } from './viewer-math';

/** The before/after wipe on the landing page. Drag or use arrow keys. */
export function mountHeroCompare(el: HTMLElement, start = 46): void {
  let pos = start;
  let dragging = false;
  const set = (p: number) => {
    pos = Math.min(100, Math.max(0, p));
    el.style.setProperty('--p', `${pos}%`);
    el.setAttribute('aria-valuenow', String(Math.round(pos)));
  };
  const fromPointer = (clientX: number) => {
    const r = el.getBoundingClientRect();
    set(percentAlong(clientX, r.left, r.width));
  };
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', 'Compare blurred and restored');
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  el.addEventListener('pointerdown', (e) => {
    dragging = true;
    el.setPointerCapture(e.pointerId);
    fromPointer(e.clientX);
  });
  el.addEventListener('pointermove', (e) => dragging && fromPointer(e.clientX));
  el.addEventListener('pointerup', () => (dragging = false));
  el.addEventListener('pointercancel', () => (dragging = false));
  el.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') set(pos - step);
    else if (e.key === 'ArrowRight') set(pos + step);
    else return;
    e.preventDefault();
  });
  set(start);
}
