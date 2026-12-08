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

/** Every way an image can come in: file picker, drag-drop onto the viewer, paste anywhere, sample links. */
export function bindImageLoading(cb: LoadingCallbacks): void {
  const input = byId('file', HTMLInputElement);
  const view = byId('view');

  for (const id of ['pick', 'replace']) byId(id).addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (f) cb.onFile(f);
    input.value = '';
  });

  for (const type of ['dragenter', 'dragover'] as const)
    view.addEventListener(type, (e) => {
      e.preventDefault();
      view.classList.add('over');
    });
  for (const type of ['dragleave', 'drop'] as const)
    view.addEventListener(type, (e) => {
      e.preventDefault();
      view.classList.remove('over');
    });
  view.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files[0];
    if (f) cb.onFile(f);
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
