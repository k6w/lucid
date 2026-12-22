import './styles/tokens.css';
import './styles/base.css';
import './styles/site.css';
import './styles/components.css';
import './styles/studio.css';

import { createEngine } from './worker/client';
import { createAppContext } from './app/app-context';
import type { FeatureMount } from './app/context';
import { createSession } from './app/session';
import { exportName, SAMPLES, type StudioState } from './app/state';
import { browserStorage, loadSettings, pickSettings, saveSettings } from './app/settings';
import { createJobView } from './ui/job';
import { createMoreMenu } from './ui/more-menu';
import { createShortcutSheet } from './ui/shortcut-sheet';
import { registerServiceWorker } from './pwa/register';
import { createControls, bindSegment, setSegment } from './ui/controls';
import { all, byId } from './ui/dom';
import { createFilmstrip } from './ui/filmstrip';
import { mountHeroCompare, mountTileCompare } from './ui/hero-compare';
import { decodeImage, downloadBlob, encodePng } from './ui/image-io';
import { bindImageLoading, fetchSample } from './ui/image-loading';
import { isStudio, startRouter, type Route } from './ui/router';
import { createToast } from './ui/toast';
import { createViewer, isTextEntry } from './ui/viewer';
import { shortcutFor } from './app/shortcuts';
import { mount as mountRegion } from './features/region';
import { mount as mountBatch } from './features/batch';
import { mount as mountReport } from './features/report';
import type { ViewMode } from './app/state';

const engine = createEngine();
const toast = createToast(byId('toast'));
const hState = byId('hState'), hud = byId('hud');
const setStatus = (text: string, working = false) => {
  hState.textContent = text;
  hState.classList.toggle('on', working);
  // The readout doubles as a progress bar.
  const pct = working && /(\d+)%/.exec(text)?.[1];
  hud.style.setProperty('--f', pct ? `${pct}%` : '0%');
};

const session = createSession({ engine, decode: decodeImage, encode: encodePng, toast, status: setStatus });

/* ── remembered engine settings (numbers only, never images) ── */
const storage = browserStorage();
{
  const { live, ...params } = loadSettings(storage);
  if (Object.keys(params).length) session.setParams(params);
  if (live === false) session.setLive(false);
}
const viewer = createViewer(() => isStudio());

/* ── routing ── */
const site = byId('site'), studio = byId('studio'), topCta = byId('topCta', HTMLAnchorElement);
function onRoute(route: Route) {
  const st = route.view === 'studio';
  site.hidden = st;
  studio.hidden = !st;
  document.body.classList.toggle('in-studio', st);
  topCta.textContent = st ? 'Back to site' : 'Open studio';
  topCta.href = st ? '#/' : '#/studio';
  topCta.className = st ? 'sb flat' : 'b';
  if (st) requestAnimationFrame(viewer.fit);
  else if (route.anchor) document.getElementById(route.anchor)?.scrollIntoView();
  else scrollTo(0, 0);
}

/* ── controls and toolbar ── */
const controls = createControls({
  onParams: (patch) => session.setParams(patch),
  onLive: (on) => session.setLive(on),
  onReset: () => session.resetSettings(),
});
const modeSeg = byId('modeSeg');
bindSegment(modeSeg, (v) => session.setMode(v as ViewMode));
const more = createMoreMenu(byId('more'), byId('moreBtn', HTMLButtonElement), byId('moreMenu'));
const sheet = createShortcutSheet(byId('keys', HTMLDialogElement), byId('keysList'), byId('keysClose'));
byId('fit').addEventListener('click', viewer.fit);
byId('z100').addEventListener('click', viewer.actualSize);
byId('mFit').addEventListener('click', viewer.fit);
byId('mZ100').addEventListener('click', viewer.actualSize);
byId('help').addEventListener('click', () => sheet.open());
const job = createJobView({
  run: byId('run', HTMLButtonElement),
  box: byId('job'),
  pct: byId('jobPct'),
  time: byId('jobTime'),
  left: byId('jobLeft'),
  bar: byId('jobBar'),
  cancel: byId('cancel', HTMLButtonElement),
  onCancel: () => session.cancelRender(),
});

/* ── shell keys: "?" for the sheet, Esc to cancel a render or close the menu ── */
// Capture phase, so Esc that cancels a render does not also clear the region behind it.
window.addEventListener('keydown', (e) => {
  // Any open dialog (Report, Batch, this sheet) owns the keyboard; it handles its own Esc.
  const inDialog = e.target instanceof Element && !!e.target.closest('dialog');
  if (!isStudio() || document.querySelector('dialog[open]') || inDialog || isTextEntry(e.target)) return;
  const action = shortcutFor(e);
  if (action === 'help') {
    e.preventDefault();
    more.close();
    sheet.open();
  } else if (action === 'escape') {
    if (more.isOpen()) more.close(true);
    else if (!session.cancelRender()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, { capture: true });
const btn = {
  auto: byId('auto', HTMLButtonElement), run: byId('run', HTMLButtonElement),
  sim: byId('sim', HTMLButtonElement), dl: byId('dl', HTMLButtonElement),
};
btn.auto.addEventListener('click', () => void session.detect());
btn.run.addEventListener('click', () => void session.render(false));
btn.sim.addEventListener('click', () => void session.applyTestBlur());
btn.dl.addEventListener('click', async () => {
  const image = session.store.get().image;
  try {
    const blob = await session.exportCurrent();
    if (blob && image) downloadBlob(blob, exportName(image.name));
  } catch {
    toast('Could not export the image', 'error');
  }
});

/* ── image in ── */
const goStudio = () => {
  if (!isStudio()) location.hash = '#/studio';
};
bindImageLoading({
  onFile(file) {
    goStudio();
    void session.openImage(file, file.name || 'pasted.png');
  },
  async onSample(name) {
    goStudio();
    try {
      await session.openImage(await fetchSample(name), `${name}.jpg`, SAMPLES[name]);
    } catch {
      toast('Could not load the sample', 'error');
    }
  },
});

/* ── state → DOM ── */
const filmstrip = createFilmstrip(byId('film'), {
  onOriginal: () => session.setMode('orig'),
  onSelect: (r) => session.selectRecord(r.id),
  onReuse: (r) => void session.reuseRecord(r.id),
});
const empty = byId('empty'), hDim = byId('hDim'), opening = byId('opening');
const pick = byId('pick', HTMLButtonElement), stage = byId('stage');
let originalUrl: string | null = null;

function renderState(s: Readonly<StudioState>, changed: ReadonlySet<keyof StudioState>) {
  if (changed.has('image') && s.image) {
    if (originalUrl) URL.revokeObjectURL(originalUrl);
    originalUrl = URL.createObjectURL(s.image.file);
    viewer.open(originalUrl, s.image.pixels.width, s.image.pixels.height);
    empty.hidden = true;
    studio.classList.remove('blank');
    hud.hidden = false;
    hDim.textContent = `${s.image.pixels.width} × ${s.image.pixels.height}`;
  }
  if (changed.has('image') || changed.has('shown')) {
    // With nothing rendered there is nothing to compare, so the divider goes.
    const first = !!s.shown && stage.classList.contains('bare');
    stage.classList.toggle('bare', !s.shown);
    if (first && s.mode === 'split') viewer.reveal();
    const shown = s.shown?.image ?? s.image?.pixels;
    if (shown) viewer.setResult(shown);
  }
  if (changed.has('mode')) {
    viewer.setMode(s.mode);
    setSegment(modeSeg, s.mode);
  }
  if (changed.has('history') || changed.has('shown') || changed.has('image')) {
    filmstrip.render({
      originalUrl,
      originalSize: s.image && { width: s.image.pixels.width, height: s.image.pixels.height },
      history: s.history,
      activeId: s.shown?.recordId ?? null,
    });
  }
  if (changed.has('opening')) {
    opening.hidden = !s.opening;
    opening.textContent = s.opening ? `Opening ${s.opening}…` : '';
    pick.disabled = !!s.opening;
    if (s.opening && s.image) setStatus(`Opening ${s.opening}`, true);
  }
  btn.auto.disabled = !s.image || s.detecting;
  btn.run.disabled = btn.sim.disabled = !s.image;
  btn.dl.disabled = !s.shown;
  controls.render(s);
  job.render(s.job);
  if (changed.has('params') || changed.has('live')) saveSettings(storage, pickSettings(s.params, s.live));
}
session.store.subscribe(renderState);
const initial = session.store.get();
renderState(initial, new Set(Object.keys(initial) as (keyof StudioState)[]));

mountHeroCompare(byId('hero'), byId('heroCmp'), byId('headline'));
all('.tile').forEach((el) => mountTileCompare(el));
startRouter(onRoute);

/* ── features ── */
const app = createAppContext({
  engine,
  session,
  toast,
  viewer: { overlay: viewer.overlay, toImage: viewer.toImage, scale: viewer.scale },
  slots: { toolbar: byId('toolbarSlot'), panel: byId('panelSlot') },
});
const features: [string, FeatureMount][] = [['region', mountRegion], ['batch', mountBatch], ['report', mountReport]];
for (const [name, mount] of features) {
  try {
    mount(app);
  } catch (e) {
    console.error(`Feature "${name}" failed to mount`, e);
  }
}

registerServiceWorker();
