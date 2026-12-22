import { DEFAULT_PARAMS, type DeblurOptions, type DeblurParams, type Engine, type EnginePhase, type NeuralInfo, type Rect, type RgbaImage } from '../engine/types';
import type { AppEvents, LoadedImage, RenderRecord } from './context';
import { createEmitter, createStore, type Emitter, type Store } from './store';
import {
  clamp, compositeRegion, formatMs, NEURAL_PREVIEW_MAX_SIDE, SCALE_LABEL, HISTORY_LIMIT, initialState, normaliseParams, PREVIEW_DEBOUNCE_MS, PREVIEW_MAX_SIDE,
  shouldApplyEstimate, TEST_BENCH_NOISE, touchesKernel, type ParamSource, type StudioState, type ViewMode,
} from './state';

export interface SessionDeps {
  engine: Engine;
  /** File bytes to pixels. */
  decode(file: Blob): Promise<RgbaImage>;
  /** Pixels to PNG bytes. */
  encode(image: RgbaImage): Promise<Blob>;
  toast(message: string, kind?: 'info' | 'error'): void;
  /** The status readout in the viewer HUD. `working` shows the pulse. */
  status(text: string, working?: boolean): void;
  now?(): number;
  debounceMs?: number;
}

export interface Session {
  store: Store<StudioState>;
  events: Emitter<AppEvents>;
  openImage(file: Blob, name: string, preset?: Partial<DeblurParams>): Promise<void>;
  setParams(patch: Partial<DeblurParams>, source?: ParamSource): void;
  setRegion(region: Rect | null): void;
  setMode(mode: ViewMode): void;
  setLive(on: boolean): void;
  detect(): Promise<void>;
  render(preview: boolean): Promise<void>;
  /** Stops a running full-quality render; the result on screen stays as it was. Returns whether one was running. */
  cancelRender(): boolean;
  /** Puts the engine settings (not the engine choice or the kernel) back to their defaults. */
  resetSettings(): void;
  applyTestBlur(): Promise<void>;
  selectRecord(id: string): void;
  reuseRecord(id: string): Promise<void>;
  /** PNG of the result on screen, or null when there is none. */
  exportCurrent(): Promise<Blob | null>;
}

const isAbort = (e: unknown, signal?: AbortSignal) => signal?.aborted || (e instanceof Error && e.name === 'AbortError');
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sameParams = (a: DeblurParams, b: DeblurParams) =>
  (Object.keys(a) as (keyof DeblurParams)[]).every((k) => Object.is(a[k], b[k]));

/** Status line for the steps before the network runs. The download happens once, then it is cached. */
function phaseText({ phase, fraction }: EnginePhase): string {
  if (phase === 'download') return `Downloading the model, once ${Math.round(clamp(fraction, 0, 1) * 100)}%`;
  return phase === 'prepare' ? 'Starting the engine' : 'Measuring the blur';
}

let seq = 0;
const newId = () => `r${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * The studio's behaviour without any DOM: the image, parameters, region, renders and history,
 * all going through the Engine. UI modules render from `store` and call these actions.
 */
export function createSession(deps: SessionDeps): Session {
  const { engine, toast, status } = deps;
  const now = deps.now ?? (() => performance.now());
  const debounceMs = deps.debounceMs ?? PREVIEW_DEBOUNCE_MS;
  const store = createStore<StudioState>(initialState());
  const events = createEmitter<AppEvents>();
  let renderCtl: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loadSeq = 0;
  /** Settings changed while a full render ran; preview them once it ends. */
  let previewAfterJob = false;
  /** The kernel belongs to the open image: measured, set by hand or part of a preset. */
  let kernelKnown = false;

  /** The neural engine never measures a kernel, so the classical ones have to before they start. */
  const needsKernel = () => !kernelKnown && store.get().params.method !== 'neural';

  const cancelPending = () => {
    previewAfterJob = false;
    clearTimeout(timer);
    renderCtl?.abort();
    renderCtl = null;
    if (store.get().job) store.set({ job: null });
  };

  const schedulePreview = () => {
    const s = store.get();
    // With no clear blur found, the image stays untouched until the user sets a kernel.
    // The neural engine does not use a kernel, so a missing one does not stop it.
    if (!s.image || !s.live || (s.noBlur && s.params.method !== 'neural')) return;
    // A preview would abort the running full render; hold it until the render ends.
    if (s.job) {
      previewAfterJob = true;
      return;
    }
    clearTimeout(timer);
    // While a kernel is being measured, its own preview follows.
    timer = setTimeout(() => {
      if (!store.get().detecting || !needsKernel()) void render(true);
    }, debounceMs);
  };

  /** Applies params; returns whether anything changed. */
  function applyParams(patch: Partial<DeblurParams>, source?: ParamSource, confidence: number | null = null): boolean {
    const s = store.get();
    const params = normaliseParams({ ...s.params, ...patch });
    const kernelChange =
      touchesKernel(patch) && (params.kind !== s.params.kind || params.size !== s.params.size || params.angle !== s.params.angle);
    const next: Partial<StudioState> = { params };
    if (source !== undefined) Object.assign(next, { source, confidence });
    else if (kernelChange) Object.assign(next, { source: 'Manual', confidence: null });
    if (kernelChange || source !== undefined) {
      next.noBlur = false;
      kernelKnown = true;
    }
    const changed = !sameParams(params, s.params);
    store.set(next);
    if (changed) events.emit('params:changed', params);
    return changed || source !== undefined;
  }

  function setParams(patch: Partial<DeblurParams>, source?: ParamSource) {
    if (!applyParams(patch, source)) return;
    const s = store.get();
    if (patch.method && patch.method !== 'neural' && s.noBlur && s.live && !s.job) {
      // Back to an image the classical engines leave alone: drop the neural result from the screen.
      cancelPending();
      store.set({ shown: null });
      status('No clear blur found');
      return;
    }
    schedulePreview();
  }

  function setRegion(region: Rect | null) {
    const prev = store.get().region;
    const same = prev === region || (!!prev && !!region && prev.x === region.x && prev.y === region.y && prev.width === region.width && prev.height === region.height);
    if (same) return;
    store.set({ region: region && { ...region } });
    events.emit('region:changed', store.get().region);
    schedulePreview();
  }

  async function openImage(file: Blob, name: string, preset?: Partial<DeblurParams>) {
    if (file.type && !file.type.startsWith('image/')) {
      toast('That file is not an image', 'error');
      return;
    }
    const mine = ++loadSeq;
    store.set({ opening: name });
    let pixels: RgbaImage;
    try {
      pixels = await deps.decode(file);
    } catch {
      if (mine === loadSeq) {
        store.set({ opening: null });
        toast('Could not read that image. Try a PNG, JPEG or WebP file.', 'error');
      }
      return;
    }
    if (mine !== loadSeq) return;
    store.set({ opening: null });
    cancelPending();
    if (store.get().region) clearRegion();
    const image: LoadedImage = { name, file, pixels };
    // Any detection still running belongs to the previous image, so the flag starts clean.
    store.set({ image, history: [], shown: null, mode: 'split', detecting: false, noBlur: false });
    status('');
    events.emit('image:loaded', image);
    kernelKnown = false;
    if (preset) {
      applyParams(preset, 'Sample');
      kernelKnown = 'size' in preset;
      await render(true);
    } else if (store.get().params.method === 'neural') {
      store.set({ source: 'Manual', confidence: null });
      await render(true);
    } else {
      await detect();
    }
  }

  /** Drops the region without scheduling a preview (a new image is about to render anyway). */
  function clearRegion() {
    store.set({ region: null });
    events.emit('region:changed', null);
  }

  async function detect() {
    if (await measureKernel()) await render(true);
  }

  /** Estimates the kernel and applies it. False when there is nothing to render with it. */
  async function measureKernel(): Promise<boolean> {
    const { image, region, params: before } = store.get();
    if (!image) return false;
    store.set({ detecting: true });
    status('Measuring blur', true);
    try {
      const est = await engine.estimate(image.pixels, region ? { region } : {});
      if (store.get().image !== image) return false;
      if (store.get().params.method === 'neural') {
        if (!renderCtl) status('');
        return false;
      }
      // A kernel set by hand in the meantime wins.
      const { kind, size, angle } = store.get().params;
      if (kind !== before.kind || size !== before.size || angle !== before.angle) return true;
      if (!shouldApplyEstimate(est.confidence)) {
        // A sharp (or unreadable) image: keep the kernel the user had, show the image as it is.
        cancelPending();
        kernelKnown = true;
        store.set({ source: 'No blur', confidence: clamp(est.confidence, 0, 1), noBlur: true, shown: null });
        status('No clear blur found');
        return false;
      }
      applyParams({ kind: est.kind, size: est.size, angle: est.angle }, 'Detected', est.confidence);
      return true;
    } catch (e) {
      if (store.get().image === image) {
        // Do not try again on every change; the kernel can be set by hand.
        kernelKnown = true;
        toast(`Detection failed. ${message(e)}`, 'error');
        status('');
      }
      return false;
    } finally {
      // A newer image may have started its own detection; leave its flag alone.
      if (store.get().image === image) store.set({ detecting: false });
    }
  }

  async function render(preview: boolean) {
    if (!store.get().image) return;
    cancelPending();
    const ctl = (renderCtl = new AbortController());
    const { signal } = ctl;
    let t0 = now();
    if (!preview) store.set({ job: { fraction: 0, startedAt: t0 } });
    if (needsKernel()) {
      const measured = await measureKernel();
      if (signal.aborted) return;
      if (!measured) {
        renderCtl = null;
        status('');
        endJob();
        return;
      }
      t0 = now();
      if (!preview) store.set({ job: { fraction: 0, startedAt: t0 } });
    }
    const { image, params, region } = store.get();
    if (!image) return;
    const label = preview ? 'Preview' : 'Rendering';
    const neural = params.method === 'neural';
    let info: NeuralInfo | undefined;
    status(label, true);
    let loaded = false;
    // A region is already a crop at full resolution, so it skips the preview downscale.
    const options: DeblurOptions = {
      signal,
      onPhase: (p) => {
        if (signal.aborted) return;
        // Downloading and starting the engine happen once; they say nothing about how long a render takes.
        if (!loaded && (p.phase === 'measure' || p.phase === 'restore')) {
          loaded = true;
          t0 = now();
        }
        if (p.phase !== 'restore') return status(phaseText(p), true);
        const job = store.get().job;
        if (!preview && job && renderCtl === ctl && p.fraction === 0) store.set({ job: { ...job, startedAt: now() } });
      },
      onInfo: (i) => (info = i),
      onProgress: (f) => {
        if (signal.aborted) return;
        const fraction = clamp(Number.isFinite(f) ? f : 0, 0, 1);
        status(`${label} ${Math.round(fraction * 100)}%`, true);
        const job = store.get().job;
        // Progress only moves forward, so a late report from a sub-task cannot pull the bar back.
        if (!preview && job && renderCtl === ctl && fraction > job.fraction) store.set({ job: { ...job, fraction } });
      },
    };
    if (region) options.region = region;
    else if (preview) options.maxSide = neural ? NEURAL_PREVIEW_MAX_SIDE : PREVIEW_MAX_SIDE;
    try {
      let result = await engine.deblur(image.pixels, params, options);
      if (signal.aborted || store.get().image !== image) return;
      if (region) result = compositeRegion(image.pixels, result, region);
      const elapsedMs = now() - t0;
      const mode = store.get().mode === 'orig' ? 'split' : store.get().mode;
      if (preview) {
        store.set({ shown: { image: result, preview: true, recordId: null, neural: info }, mode, noBlur: neural && store.get().noBlur });
      } else {
        const record: RenderRecord = { id: newId(), params, region, result, neural: info, elapsedMs, createdAt: new Date().toISOString() };
        store.set({
          history: [...store.get().history, record].slice(-HISTORY_LIMIT),
          shown: { image: result, preview: false, recordId: record.id, neural: info },
          mode,
          job: null,
          noBlur: neural && store.get().noBlur,
        });
        events.emit('render:done', record);
      }
      const how = info ? ` · ${SCALE_LABEL[info.scale] ?? 'Reduced'} blur` : '';
      status(`${preview ? 'Preview' : 'Full quality'}${how} · ${formatMs(elapsedMs)}`);
    } catch (e) {
      if (isAbort(e, signal)) return;
      toast(`Render failed. ${message(e)}`, 'error');
      status('');
    } finally {
      if (renderCtl === ctl) {
        renderCtl = null;
        if (!preview) endJob();
      }
    }
  }

  async function applyTestBlur() {
    const { image, params } = store.get();
    if (!image) return;
    cancelPending();
    status('Applying blur', true);
    try {
      const out = await engine.blur(image.pixels, { kind: params.kind, size: params.size, angle: params.angle }, TEST_BENCH_NOISE);
      await openImage(await deps.encode(out), 'blurred.png');
    } catch (e) {
      toast(message(e), 'error');
      status('');
    }
  }

  const findRecord = (id: string) => store.get().history.find((r) => r.id === id);

  /** Clears the job and shows any settings changed while it ran. */
  function endJob() {
    const pending = previewAfterJob;
    previewAfterJob = false;
    if (store.get().job) store.set({ job: null });
    if (pending) schedulePreview();
  }

  function cancelRender(): boolean {
    if (!store.get().job) return false;
    const pending = previewAfterJob;
    cancelPending();
    status('Render cancelled');
    previewAfterJob = pending;
    endJob();
    return true;
  }

  function resetSettings() {
    const { scale, strength, iterations, sharpen } = DEFAULT_PARAMS;
    setParams({ scale, strength, iterations, sharpen });
  }

  function selectRecord(id: string) {
    const r = findRecord(id);
    if (r) store.set({ shown: { image: r.result, preview: false, recordId: r.id, neural: r.neural }, mode: 'split' });
  }

  async function reuseRecord(id: string) {
    const r = findRecord(id);
    if (!r) return;
    try {
      await openImage(await deps.encode(r.result), 'pass.png');
    } catch (e) {
      toast(message(e), 'error');
    }
  }

  return {
    store,
    events,
    openImage,
    setParams,
    setRegion,
    setMode: (mode) => store.set({ mode }),
    setLive(on) {
      store.set({ live: on });
      if (on) schedulePreview();
      else clearTimeout(timer);
    },
    detect,
    render,
    cancelRender,
    resetSettings,
    applyTestBlur,
    selectRecord,
    reuseRecord,
    async exportCurrent() {
      const shown = store.get().shown;
      return shown ? deps.encode(shown.image) : null;
    },
  };
}
