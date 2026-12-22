import type { FeatureMount } from '../../app/context';
import { createReportDialog } from './dialog';
import './report.css';

/** Report feature: toolbar button and a dialog to export an HTML + JSON case report and verify files against one. */
export const mount: FeatureMount = (app) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'sb flat rp-tool';
  button.textContent = 'Report';
  button.disabled = true;
  const dialog = createReportDialog(app);
  button.addEventListener('click', () => dialog.open());
  app.slots.toolbar.append(button);

  const sync = (): void => {
    button.disabled = !app.getImage() || app.getHistory().length === 0;
  };
  app.on('render:done', sync);
  app.on('image:loaded', sync);
  app.on('image:cleared', sync);
  sync();
};
