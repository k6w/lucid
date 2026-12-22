import { isSampleName, type SampleName } from '../app/state';
import { all, byId } from './dom';

export interface LoadingCallbacks {
  onFile(file: File): void;
  onSample(name: SampleName): void;
}

/** Sample URLs relative to the page, so the build works from any sub-path. */
export const sampleUrl = (name: SampleName): string => `${import.meta.env.BASE_URL}samples/${name}_blur.jpg`;

export async function fetchSample(name: SampleName): Promise<File> {
  const res = await fetch(sampleUrl(name));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new File([await res.blob()], `${name}.jpg`, { type: 'image/jpeg' });
}

/** Every way an image can come in: file picker, drop or paste anywhere, sample links. */
export function bindImageLoading(cb: LoadingCallbacks): void {
  const input = byId('file', HTMLInputElement);

  for (const el of [...all('[data-pick]'), byId('replace')]) el.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (f) cb.onFile(f);
    input.value = '';
  });

  // Dialogs have drop zones of their own.
  const elsewhere = (e: DragEvent) => e.target instanceof Element && !!e.target.closest('dialog');
  const over = (on: boolean) => document.body.classList.toggle('over', on);
  window.addEventListener('dragover', (e) => {
    if (elsewhere(e) || !e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    over(true);
  });
  // No related target: the drag left the window.
  window.addEventListener('dragleave', (e) => !e.relatedTarget && over(false));
  window.addEventListener('drop', (e) => {
    over(false);
    if (elsewhere(e)) return;
    const f = e.dataTransfer?.files[0];
    if (!f) return;
    e.preventDefault();
    cb.onFile(f);
  });

  window.addEventListener('paste', (e) => {
    const f = e.clipboardData?.files[0];
    if (!f) return;
    e.preventDefault();
    cb.onFile(f);
  });

  for (const el of all('[data-sample]'))
    el.addEventListener('click', () => {
      const name = el.dataset.sample;
      if (isSampleName(name)) cb.onSample(name);
    });
}
