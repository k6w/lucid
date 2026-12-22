import { percentAlong } from './viewer-math';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Moves an element's --p (0..100%) smoothly to wherever it is sent. */
function glide(el: HTMLElement, start: number) {
  let at = start, target = start, frame = 0;
  const show = () => el.style.setProperty('--p', `${at.toFixed(2)}%`);
  const step = () => {
    at += (target - at) * 0.14;
    if (Math.abs(target - at) < 0.05) at = target;
    show();
    frame = at === target ? 0 : requestAnimationFrame(step);
  };
  show();
  return (p: number) => {
    target = p;
    if (still()) {
      at = p;
      show();
    } else if (!frame) frame = requestAnimationFrame(step);
  };
}

/** Where the space between the headline's two halves falls, or null when they are stacked or not on screen. */
function gap(headline: HTMLElement): number | null {
  const [a, b] = [...headline.children].map((c) => c.getBoundingClientRect());
  if (!a?.width || !b || b.left < a.right) return null;
  return percentAlong((a.right + b.left) / 2, 0, innerWidth);
}

/** The landing page's opening photograph. `track` follows the mouse, a finger or the arrow keys; `el` shows the wipe. */
export function mountHeroCompare(el: HTMLElement, track: HTMLElement, headline: HTMLElement): void {
  let pos = 50;
  const send = glide(el, still() ? pos : 100);
  const set = (p: number) => {
    pos = Math.min(100, Math.max(0, p));
    send(pos);
    track.setAttribute('aria-valuenow', String(Math.round(pos)));
  };
  const follow = (e: PointerEvent) => {
    const r = track.getBoundingClientRect();
    set(percentAlong(e.clientX, r.left, r.width));
  };
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-label', 'Compare blurred and restored');
  track.setAttribute('aria-valuemin', '0');
  track.setAttribute('aria-valuemax', '100');
  let touched = false;
  track.addEventListener('pointerdown', (e) => {
    touched = true;
    track.setPointerCapture(e.pointerId);
    follow(e);
  });
  // A mouse only has to point; a finger drags. Browsers also report a move when the page appears under
  // a resting mouse, which must not cut the opening short, so the first position only counts as a start.
  let from: { x: number; y: number } | null = null;
  track.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && !touched) {
      from ??= { x: e.clientX, y: e.clientY };
      if (from.x === e.clientX && from.y === e.clientY) return;
    }
    touched = true;
    follow(e);
  });
  track.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === 'ArrowLeft') set(pos - step);
    else if (e.key === 'ArrowRight') set(pos + step);
    else return;
    touched = true;
    e.preventDefault();
  });
  track.setAttribute('aria-valuenow', String(pos));
  // The opening moment: all blurred, then the sharp half sweeps in once everything can be drawn.
  const ready = [...[...el.querySelectorAll('img')].map((i) => i.decode()), document.fonts.ready];
  void Promise.allSettled(ready).then(() => setTimeout(() => !touched && set(gap(headline) ?? pos), 350));
}

/** A sample photograph whose wipe follows the mouse and settles back when it leaves. */
export function mountTileCompare(el: HTMLElement, rest = 50): void {
  const send = glide(el, rest);
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    send(percentAlong(e.clientX, r.left, r.width));
  });
  el.addEventListener('pointerleave', () => send(rest));
}
