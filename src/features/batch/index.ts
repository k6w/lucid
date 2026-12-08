import type { FeatureMount } from '../../app/context';
import { BatchDialog } from './dialog';
import './batch.css';

/** Batch: run the studio's current settings over many photos or video frames and zip the results. */
export const mount: FeatureMount = (app) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sb flat bt-open';
  btn.title = 'Deblur many photos or video frames with these settings';
  btn.innerHTML =
    '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8h12v12H8zM4 16V4h12"/></svg><span>Batch</span><span class="bt-badge" hidden></span>';
  const badge = btn.querySelector<HTMLElement>('.bt-badge')!;
  let dialog: BatchDialog | null = null;
  btn.onclick = () => {
    dialog ??= new BatchDialog(app, (label) => {
      badge.hidden = !label;
      badge.textContent = label;
    });
    dialog.open();
  };
  app.slots.toolbar.append(btn);
};
