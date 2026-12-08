import type { DeblurOptions, DeblurParams, Engine, Rect, RgbaImage } from '../engine/types';
import type { AppEvents, LoadedImage, RenderRecord } from './context';
import { createEmitter, createStore, type Emitter, type Store } from './store';
import {
  compositeRegion, formatMs, HISTORY_LIMIT, initialState, normaliseParams, PREVIEW_DEBOUNCE_MS, PREVIEW_MAX_SIDE,
  TEST_BENCH_NOISE, touchesKernel, type ParamSource, type StudioState, type ViewMode,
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

  const cancelPending = () => {
    clearTimeout(timer);
    renderCtl?.abort();
    renderCtl = null;
  };

  const schedulePreview = () => {
    const s = store.get();
    if (!s.image || !s.live) return;
    clearTimeout(timer);
    timer = setTimeout(() => void render(true), debounceMs);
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
    const changed = !sameParams(params, s.params);
    store.set(next);
    if (changed) events.emit('params:changed', params);
    return changed || source !== undefined;
  }

  function setParams(patch: Partial<DeblurParams>, source?: ParamSource) {
    if (applyParams(patch, source)) schedulePreview();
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
    let pixels: RgbaImage;
    try {
      pixels = await deps.decode(file);
    } catch {
      if (mine === loadSeq) toast('Could not read that image', 'error');
      return;
    }
    if (mine !== loadSeq) return;
    cancelPending();
    if (store.get().region) clearRegion();
    const image: LoadedImage = { name, file, pixels };
    // Any detection still running belongs to the previous image, so the flag starts clean.
    store.set({ image, history: [], shown: null, mode: 'split', detecting: false });
    status('');
    events.emit('image:loaded', image);
    if (preset) {
      applyParams(preset, 'Sample');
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
    const { image, region } = store.get();
    if (!image) return;
    store.set({ detecting: true });
    status('Measuring blur', true);
    try {
      const est = await engine.estimate(image.pixels, region ? { region } : {});
      if (store.get().image !== image) return;
      applyParams({ kind: est.kind, size: est.size, angle: est.angle }, 'Detected', est.confidence);
      await render(true);
    } catch (e) {
      if (store.get().image === image) {
        toast(`Detection failed. ${message(e)}`, 'error');
        status('');
      }
    } finally {
      // A newer image may have started its own detection; leave its flag alone.
      if (store.get().image === image) store.set({ detecting: false });
    }
  }

  async function render(preview: boolean) {
    const { image, params, region } = store.get();
    if (!image) return;
    cancelPending();
    const ctl = (renderCtl = new AbortController());
    const { signal } = ctl;
    const label = preview ? 'Preview' : 'Rendering';
    status(label, true);
    // A region is already a crop at full resolution, so it skips the preview downscale.
    const options: DeblurOptions = {
      signal,
      onProgress: (f) => !signal.aborted && status(`${label} ${Math.round(Math.min(1, Math.max(0, f)) * 100)}%`, true),
    };
    if (region) options.region = region;
    else if (preview) options.maxSide = PREVIEW_MAX_SIDE;
    const t0 = now();
    try {
      let result = await engine.deblur(image.pixels, params, options);
      if (signal.aborted || store.get().image !== image) return;
      if (region) result = compositeRegion(image.pixels, result, region);
      const elapsedMs = now() - t0;
      const mode = store.get().mode === 'orig' ? 'split' : store.get().mode;
      if (preview) {
        store.set({ shown: { image: result, preview: true, recordId: null }, mode });
      } else {
        const record: RenderRecord = { id: newId(), params, region, result, elapsedMs, createdAt: new Date().toISOString() };
        store.set({
          history: [...store.get().history, record].slice(-HISTORY_LIMIT),
          shown: { image: result, preview: false, recordId: record.id },
          mode,
        });
        events.emit('render:done', record);
      }
      status(`${preview ? 'Preview' : 'Full quality'} · ${formatMs(elapsedMs)}`);
    } catch (e) {
      if (isAbort(e, signal)) return;
      toast(`Render failed. ${message(e)}`, 'error');
      status('');
    } finally {
      if (renderCtl === ctl) renderCtl = null;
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

  function selectRecord(id: string) {
    const r = findRecord(id);
    if (r) store.set({ shown: { image: r.result, preview: false, recordId: r.id }, mode: 'split' });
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
      if (on && store.get().image) void render(true);
      else clearTimeout(timer);
    },
    detect,
    render,
    applyTestBlur,
    selectRecord,
    reuseRecord,
    async exportCurrent() {
      const shown = store.get().shown;
      return shown ? deps.encode(shown.image) : null;
    },
  };
}
