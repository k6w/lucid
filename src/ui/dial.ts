import type { Kernel } from '../engine/types';
import { dialAngle } from './viewer-math';

const RING = '#3a3a3a', TICK_MAJOR = '#666', STROKE = '#f2f2f2', ACCENT = '#ff4f1a';

/** Draws the kernel: a stroke for motion blur (length and angle), a soft disc for focus blur. */
export function drawDial(canvas: HTMLCanvasElement, k: Kernel): void {
  const x = canvas.getContext('2d');
  if (!x) return;
  const N = canvas.width, R = N / 2 - 6;
  x.clearRect(0, 0, N, N);
  x.save();
  x.translate(N / 2, N / 2);
  x.strokeStyle = RING;
  x.lineWidth = 2;
  x.beginPath();
  x.arc(0, 0, R, 0, Math.PI * 2);
  x.stroke();
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12, l = i % 6 ? 6 : 12;
    x.strokeStyle = i % 6 ? RING : TICK_MAJOR;
    x.beginPath();
    x.moveTo(Math.cos(a) * (R - l), Math.sin(a) * (R - l));
    x.lineTo(Math.cos(a) * R, Math.sin(a) * R);
    x.stroke();
  }
  if (k.kind === 'motion') {
    const a = (k.angle * Math.PI) / 180;
    const hl = 14 + (R - 34) * Math.min(k.size / 100, 1) ** 0.6;
    const dx = Math.cos(a) * hl, dy = -Math.sin(a) * hl;
    x.strokeStyle = STROKE;
    x.lineWidth = 6;
    x.lineCap = 'round';
    x.beginPath();
    x.moveTo(-dx, -dy);
    x.lineTo(dx, dy);
    x.stroke();
    x.fillStyle = ACCENT;
    x.beginPath();
    x.arc(Math.cos(a) * (R - 22), -Math.sin(a) * (R - 22), 5, 0, Math.PI * 2);
    x.fill();
  } else {
    const r = 10 + (R - 26) * Math.min(k.size / 30, 1) ** 0.6;
    const g = x.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, 'rgba(242,242,242,1)');
    g.addColorStop(0.5, 'rgba(242,242,242,.35)');
    g.addColorStop(1, 'rgba(242,242,242,0)');
    x.fillStyle = g;
    x.beginPath();
    x.arc(0, 0, r, 0, Math.PI * 2);
    x.fill();
  }
  x.restore();
}

/**
 * The dial is a slider for the motion angle: drag on it, or focus it and use the arrow keys
 * (Shift for 10°, Home/End for the limits). `enabled` is checked per event (focus blur has no angle).
 */
export function bindDial(canvas: HTMLCanvasElement, enabled: () => boolean, onAngle: (deg: number) => void, angle: () => number): void {
  let dragging = false;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'slider');
  canvas.setAttribute('aria-label', 'Blur angle');
  canvas.setAttribute('aria-valuemin', '-90');
  canvas.setAttribute('aria-valuemax', '90');
  const set = (e: PointerEvent) => {
    if (!enabled()) return;
    const r = canvas.getBoundingClientRect();
    onAngle(dialAngle(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2));
  };
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    canvas.setPointerCapture(e.pointerId);
    set(e);
  });
  canvas.addEventListener('pointermove', (e) => dragging && set(e));
  canvas.addEventListener('pointerup', () => (dragging = false));
  canvas.addEventListener('pointercancel', () => (dragging = false));
  canvas.addEventListener('keydown', (e) => {
    if (!enabled()) return;
    const step = e.shiftKey ? 10 : 1;
    const a = angle();
    let next: number;
    // Up/Right turn counter-clockwise, matching the drawn angle.
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = a + step;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = a - step;
    else if (e.key === 'PageUp') next = a + 15;
    else if (e.key === 'PageDown') next = a - 15;
    else if (e.key === 'Home') next = -90;
    else if (e.key === 'End') next = 90;
    else return;
    e.preventDefault();
    e.stopPropagation();
    onAngle(Math.max(-90, Math.min(90, next)));
  });
}
