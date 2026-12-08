import { formatElapsed, formatRemaining, percent, remainingMs, type RenderJob } from '../app/state';

export interface JobViewElements {
  /** The "Render full quality" button the progress box replaces. */
  run: HTMLButtonElement;
  box: HTMLElement;
  pct: HTMLElement;
  time: HTMLElement;
  left: HTMLElement;
  /** role=progressbar; its first child is the fill. */
  bar: HTMLElement;
  cancel: HTMLButtonElement;
  onCancel(): void;
  now?(): number;
}

/**
 * Progress for a full-quality render, in place of the render button: percentage, elapsed time,
 * a remaining-time estimate once there is enough to go on, a bar and Cancel.
 */
export function createJobView(el: JobViewElements) {
  const now = el.now ?? (() => performance.now());
  const fill = el.bar.firstElementChild as HTMLElement | null;
  let job: RenderJob | null = null;
  let tick: ReturnType<typeof setInterval> | undefined;

  el.cancel.addEventListener('click', () => el.onCancel());

  const paint = () => {
    if (!job) return;
    const p = percent(job.fraction);
    el.pct.textContent = `Rendering ${p}`;
    const left = remainingMs(job, now());
    // Short enough for one line beside Cancel: "4.2 s elapsed", then "12.3 s · about 30 s left".
    el.time.textContent = formatElapsed(now() - job.startedAt) + (left == null ? ' elapsed' : '');
    el.left.textContent = left == null ? '' : `· ${formatRemaining(left)}`;
    el.bar.setAttribute('aria-valuenow', String(Math.round(job.fraction * 100)));
    if (fill) fill.style.transform = `scaleX(${job.fraction})`;
  };

  function render(next: RenderJob | null): void {
    if (next === job) return;
    const started = !job && next;
    const ended = job && !next;
    job = next;
    el.box.hidden = !job;
    el.run.hidden = !!job;
    if (started) {
      // The render button just disappeared under the user's focus; hand it to Cancel.
      if (document.activeElement === el.run || document.activeElement === document.body) el.cancel.focus();
      clearInterval(tick);
      tick = setInterval(paint, 200);
    }
    if (ended) {
      clearInterval(tick);
      if (document.activeElement === el.cancel || document.activeElement === document.body) el.run.focus();
    }
    paint();
  }

  return { render };
}
