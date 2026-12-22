import type { RenderRecord } from '../app/context';
import { kernelDetail, METHOD_LABEL } from '../app/state';
import { thumbnailUrl } from './image-io';

export interface FilmstripInput {
  originalUrl: string | null;
  originalSize: { width: number; height: number } | null;
  history: readonly RenderRecord[];
  activeId: string | null;
}

export interface FilmstripCallbacks {
  onOriginal(): void;
  onSelect(record: RenderRecord): void;
  /** Double-click: use this pass as the new input. */
  onReuse(record: RenderRecord): void;
}

/** The strip of passes under the viewer: the original first, then every full-quality render. */
export function createFilmstrip(el: HTMLElement, cb: FilmstripCallbacks) {
  const thumbs = new Map<string, Promise<string>>();
  el.setAttribute('aria-label', 'Rendered passes');

  const thumb = (r: RenderRecord) => {
    let p = thumbs.get(r.id);
    if (!p) thumbs.set(r.id, (p = thumbnailUrl(r.result)));
    return p;
  };

  const cell = (title: string, sub: string, on: boolean, src: string | Promise<string>, click: () => void, dbl?: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = on ? 'cell on' : 'cell';
    b.setAttribute('aria-pressed', String(on));
    const img = new Image();
    img.alt = '';
    if (typeof src === 'string') img.src = src;
    else void src.then((u) => (img.src = u)).catch(() => {});
    const d = document.createElement('div');
    const t = document.createElement('b');
    t.textContent = title;
    d.append(t, sub);
    b.append(img, d);
    b.addEventListener('click', click);
    if (dbl) {
      b.addEventListener('dblclick', dbl);
      b.title = 'Double-click to use as the new input';
    }
    return b;
  };

  function render(s: FilmstripInput): void {
    // Drop thumbnails for passes that left the strip.
    const ids = new Set(s.history.map((r) => r.id));
    for (const [id, p] of thumbs) {
      if (!ids.has(id)) {
        thumbs.delete(id);
        void p.then((u) => URL.revokeObjectURL(u)).catch(() => {});
      }
    }
    if (!s.history.length || !s.originalUrl || !s.originalSize) {
      el.replaceChildren();
      return;
    }
    const cells = [cell('Original', `${s.originalSize.width}×${s.originalSize.height}`, false, s.originalUrl, cb.onOriginal)];
    s.history.forEach((r, i) =>
      cells.push(cell(`${i + 1}. ${METHOD_LABEL[r.params.method]}`, kernelDetail(r.params, r.neural), r.id === s.activeId, thumb(r),
        () => cb.onSelect(r), () => cb.onReuse(r))),
    );
    el.replaceChildren(...cells);
    el.scrollLeft = el.scrollWidth;
  }

  return { render };
}
