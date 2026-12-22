/** The Batch dialog: sources, queue, run loop and output. */
import type { AppContext } from '../../app/context';
import type { DeblurParams, EnginePhase, NeuralInfo, Rect, RgbaImage } from '../../engine/types';
import { decodeImage, downloadBlob, encodePng, looksLikeImage, thumbnailUrl } from '../../ui/image-io';
import { buildManifest, clampRegion, frameOutputName, imageOutputName, manifestSettings, settingsSummary, uniqueName, type ManifestEntry } from './naming';
import { createItem, formatMs, nextRunnable, summarize, transition, type QueueEvent, type QueueItem } from './queue';
import { MAX_FRAMES, formatTime, planFrames, type FramePlan, type StepUnit } from './schedule';
import { fileThumbUrl } from './thumbs';
import { TEMPLATE, ICON } from './template';
import { detectFps, grabFrame, prepareVideo, supportsFrameCallback } from './video';
import { ZipWriter, crc32Blob } from './zip';

interface VideoSource {
  name: string;
  url: string;
  /** Hidden player used only for extraction, so the preview stays where the user left it. */
  reader: HTMLVideoElement | null;
  /** Queue entries that still need this video. */
  users: number;
}

type Source = { kind: 'image'; file: File } | { kind: 'frame'; video: VideoSource; index: number; time: number };

interface Output {
  blob: Blob;
  crc: number;
  width: number;
  height: number;
  region: Rect | null;
  settings: DeblurParams;
  neural?: NeuralInfo;
}

interface Entry {
  item: QueueItem;
  source: Source;
  outName: string;
  thumb: string | null;
  output: Output | null;
  row: HTMLLIElement;
}

const STATUS_LABEL: Record<QueueItem['status'], string> = {
  waiting: 'Waiting',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
};

export class BatchDialog {
  readonly el: HTMLDialogElement;
  private entries: Entry[] = [];
  private seq = 0;
  private abort: AbortController | null = null;
  private running = false;
  private video: VideoSource | null = null;
  private plan: FramePlan | null = null;
  private unit: StepUnit = 'frames';
  private thumbing: Promise<void> = Promise.resolve();
  private refs = new Map<string, HTMLElement>();

  constructor(
    private app: AppContext,
    private onActivity: (label: string) => void,
  ) {
    this.el = document.createElement('dialog');
    this.el.className = 'bt';
    this.el.setAttribute('aria-labelledby', 'bt-title');
    this.el.innerHTML = TEMPLATE;
    this.el.querySelectorAll<HTMLElement>('[data-ref]').forEach((n) => this.refs.set(n.dataset.ref!, n));
    document.body.append(this.el);
    this.wire();
    this.app.on('params:changed', () => this.renderSummary());
    this.app.on('region:changed', () => this.renderSummary());
    this.renderAll();
  }

  open(): void {
    this.renderSummary();
    if (!this.el.open) this.el.showModal();
  }

  private ref<T extends HTMLElement = HTMLElement>(name: string): T {
    const n = this.refs.get(name);
    if (!n) throw new Error(`batch: missing [data-ref=${name}]`);
    return n as T;
  }

  private input(name: string): HTMLInputElement {
    return this.ref<HTMLInputElement>(name);
  }

  /* ── wiring ── */

  private wire(): void {
    this.ref('close').onclick = () => this.el.close();
    // A click on the backdrop lands on the dialog element itself.
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.el.close();
    });

    const tabs = [...this.el.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    const select = (t: HTMLButtonElement) => {
      for (const b of tabs) {
        const on = b === t;
        b.classList.toggle('on', on);
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
        const pane = this.el.querySelector<HTMLElement>(`#${b.getAttribute('aria-controls')}`);
        if (pane) pane.hidden = !on;
      }
    };
    tabs.forEach((t, i) => {
      t.onclick = () => select(t);
      t.onkeydown = (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]!;
        select(n);
        n.focus();
      };
    });

    const fileImg = this.input('fileImg'), fileVid = this.input('fileVid');
    this.ref('pickImg').onclick = () => fileImg.click();
    this.ref('pickVid').onclick = () => fileVid.click();
    fileImg.onchange = () => {
      this.addImages([...(fileImg.files ?? [])]);
      fileImg.value = '';
    };
    fileVid.onchange = () => {
      const f = fileVid.files?.[0];
      if (f) void this.loadVideo(f);
      fileVid.value = '';
    };
    this.dropZone(this.ref('dropImg'), (files) => this.addImages(files));
    this.dropZone(this.ref('dropVid'), (files) => {
      const f = files.find((x) => x.type.startsWith('video/')) ?? files[0];
      if (f) void this.loadVideo(f);
    });

    for (const k of ['start', 'end', 'step', 'fps']) this.ref(k).addEventListener('input', () => this.renderPlan());
    this.ref('fps').addEventListener('input', () => (this.ref('fpsNote').textContent = 'set by you'));
    const video = this.ref<HTMLVideoElement>('video');
    this.ref('startNow').onclick = () => {
      this.input('start').value = video.currentTime.toFixed(2);
      this.renderPlan();
    };
    this.ref('endNow').onclick = () => {
      this.input('end').value = video.currentTime.toFixed(2);
      this.renderPlan();
    };
    const unitBtns = [...this.ref('unit').querySelectorAll<HTMLButtonElement>('button')];
    for (const b of unitBtns) {
      b.onclick = () => {
        this.unit = b.dataset.unit as StepUnit;
        for (const x of unitBtns) {
          x.classList.toggle('on', x === b);
          x.setAttribute('aria-checked', String(x === b));
        }
        const step = this.input('step');
        step.step = this.unit === 'frames' ? '1' : '0.1';
        step.min = this.unit === 'frames' ? '1' : '0.05';
        this.renderPlan();
      };
    }
    this.ref('addFrames').onclick = () => this.addFrames();

    this.ref('run').onclick = () => void this.run();
    this.ref('cancel').onclick = () => this.abort?.abort();
    this.ref('zip').onclick = () => void this.downloadAll();
    this.ref('clear').onclick = () => this.clear();
    this.ref('list').addEventListener('click', (e) => this.onRowAction(e));
  }

  private dropZone(zone: HTMLElement, take: (files: File[]) => void): void {
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('over');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      take([...(e.dataTransfer?.files ?? [])]);
    });
  }

  /* ── sources ── */

  private taken(): Set<string> {
    return new Set(['manifest.json', ...this.entries.map((e) => e.outName.toLowerCase())]);
  }

  addImages(files: File[]): void {
    const images = files.filter(looksLikeImage);
    const skipped = files.length - images.length;
    if (skipped) this.app.toast(`Skipped ${skipped} file${skipped === 1 ? '' : 's'} that ${skipped === 1 ? "isn't an image" : "aren't images"}`, 'error');
    if (!images.length) return;
    const taken = this.taken();
    for (const file of images) {
      const e = this.addEntry(file.name, { kind: 'image', file }, uniqueName(imageOutputName(file.name), taken));
      // Thumbnails one at a time in the background; a full decode happens only when the item runs.
      this.thumbing = this.thumbing.then(async () => {
        if (!this.entries.includes(e) || e.thumb) return;
        try {
          const url = await fileThumbUrl(file);
          if (this.entries.includes(e) && !e.thumb) this.setThumb(e, url);
          else URL.revokeObjectURL(url);
        } catch {
          /* undecodable: the run reports it */
        }
      });
    }
    this.renderFooter();
  }

  private async loadVideo(file: File): Promise<void> {
    const video = this.ref<HTMLVideoElement>('video');
    const old = this.video;
    const src: VideoSource = { name: file.name, url: URL.createObjectURL(file), reader: null, users: 0 };
    this.video = src;
    this.plan = null;
    if (old && old.users === 0) this.releaseVideo(old);
    this.ref('vidBox').hidden = false;
    this.ref('dropVid').classList.add('slim');
    this.ref('vidName').textContent = file.name;
    this.ref('plan').textContent = 'Reading the video…';
    this.ref('fpsNote').textContent = '';
    this.ref<HTMLButtonElement>('addFrames').disabled = true;
    try {
      const duration = await prepareVideo(video, src.url);
      if (this.video !== src) return;
      this.input('start').value = '0';
      this.input('end').value = duration.toFixed(2);
      this.input('start').max = this.input('end').max = duration.toFixed(2);
      this.renderPlan();
      this.ref('fpsNote').textContent = 'measuring…';
      const fps = await detectFps(video);
      if (this.video !== src) return;
      if (fps) {
        this.input('fps').value = String(fps);
        this.ref('fpsNote').textContent = 'measured';
      } else {
        this.ref('fpsNote').textContent = supportsFrameCallback() ? 'assumed, couldn’t measure' : 'assumed';
      }
      this.renderPlan();
    } catch (err) {
      if (this.video !== src) return;
      this.ref('vidBox').hidden = true;
      this.ref('dropVid').classList.remove('slim');
      this.app.toast(`Couldn't open ${file.name}: ${message(err)}. Try an MP4 (H.264) or WebM file.`, 'error');
      this.video = null;
      this.releaseVideo(src);
      video.removeAttribute('src');
      video.load();
    }
  }

  private num(name: string): number {
    return parseFloat(this.input(name).value);
  }

  private renderPlan(): void {
    const video = this.ref<HTMLVideoElement>('video');
    const out = this.ref('plan');
    const add = this.ref<HTMLButtonElement>('addFrames');
    if (!this.video || !Number.isFinite(video.duration)) {
      add.disabled = true;
      return;
    }
    const plan = planFrames({
      duration: video.duration,
      start: this.num('start'),
      end: this.num('end'),
      step: this.num('step'),
      unit: this.unit,
      fps: this.num('fps'),
    });
    this.plan = plan;
    const n = plan.frames.length;
    add.disabled = n === 0;
    add.textContent = n ? `Add ${n} frame${n === 1 ? '' : 's'} to queue` : 'Add frames to queue';
    const first = plan.frames[0], last = plan.frames.at(-1);
    out.classList.toggle('warn', plan.truncated);
    if (!first || !last) {
      out.textContent = 'No frames in that range.';
      return;
    }
    let text = `${n} frame${n === 1 ? '' : 's'} from ${formatTime(first.time)} to ${formatTime(last.time)}, one every ${+plan.stepSeconds.toFixed(3)} s.`;
    text += plan.truncated
      ? ` The range has ${plan.total}; only the first ${MAX_FRAMES} are taken. Raise the step or narrow the range.`
      : ` Up to ${MAX_FRAMES} frames per batch.`;
    out.textContent = text;
  }

  private addFrames(): void {
    const src = this.video, plan = this.plan;
    if (!src || !plan) return;
    const unfinished = this.entries.filter((e) => e.source.kind === 'frame' && e.item.status !== 'done').length;
    const frames = plan.frames.slice(0, Math.max(0, MAX_FRAMES - unfinished));
    if (frames.length < plan.frames.length) {
      this.app.toast(`The queue holds up to ${MAX_FRAMES} unfinished frames; added ${frames.length}`, 'error');
    }
    const taken = this.taken();
    for (const f of frames) {
      src.users++;
      const name = `${src.name} @ ${formatTime(f.time)}`;
      this.addEntry(name, { kind: 'frame', video: src, index: f.index, time: f.time }, uniqueName(frameOutputName(f.index), taken));
    }
    this.renderFooter();
  }

  private releaseVideo(v: VideoSource): void {
    if (v === this.video) return;
    if (v.reader) {
      v.reader.removeAttribute('src');
      v.reader.load();
      v.reader.remove();
      v.reader = null;
    }
    URL.revokeObjectURL(v.url);
  }

  /* ── queue rows ── */

  private addEntry(label: string, source: Source, outName: string): Entry {
    const row = document.createElement('li');
    row.className = 'bt-row';
    const e: Entry = { item: createItem(`b${++this.seq}`, label), source, outName, thumb: null, output: null, row };
    row.dataset.id = e.item.id;
    this.entries.push(e);
    this.ref('list').append(row);
    this.renderRow(e);
    return e;
  }

  private setThumb(e: Entry, url: string): void {
    if (e.thumb) URL.revokeObjectURL(e.thumb);
    e.thumb = url;
    this.renderRow(e);
  }

  private renderRow(e: Entry): void {
    const { item } = e;
    const busy = item.status === 'running';
    const thumb = e.thumb
      ? `<img src="${e.thumb}" alt="">`
      : `<span class="bt-ph">${e.source.kind === 'frame' ? formatTime(e.source.time) : ''}</span>`;
    const sub =
      item.status === 'failed' && item.error
        ? `<span class="bt-sub bt-err">${esc(item.error)}</span>`
        : `<span class="bt-sub">${esc(e.outName)}${e.output ? ` · ${e.output.width} × ${e.output.height}` : ''}</span>`;
    const status = busy ? `${STATUS_LABEL.running} <span class="bt-pct">${Math.round(item.progress * 100)}%</span>` : STATUS_LABEL[item.status];
    let actions = '';
    if (item.status === 'done') {
      actions += btn('open', `Open ${e.outName} in the studio`, 'Open in studio', ICON.open);
      actions += btn('save', `Download ${e.outName}`, 'Download PNG', ICON.down);
    } else if (item.status === 'failed') {
      actions += btn('retry', `Retry ${item.name}`, 'Retry', ICON.retry);
    }
    if (!busy && !this.running) actions += btn('remove', `Remove ${item.name} from the queue`, 'Remove', ICON.remove);
    e.row.dataset.status = item.status;
    e.row.innerHTML = `
      <div class="bt-th">${thumb}</div>
      <div class="bt-meta"><b title="${esc(item.name)}">${esc(item.name)}</b>${sub}
        ${busy ? `<progress max="1" value="${item.progress}" aria-label="Progress for ${esc(item.name)}"></progress>` : ''}</div>
      <span class="bt-st">${status}</span>
      <span class="bt-ms">${item.ms !== null ? formatMs(item.ms) : ''}</span>
      <div class="bt-act">${actions}</div>`;
  }

  /** The neural engine's steps before it computes pixels, mostly the one-time model download. */
  private renderPhase({ phase, fraction }: EnginePhase): void {
    if (phase === 'download') this.ref('status').textContent = `Downloading the model, once ${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
    else if (phase !== 'restore') this.ref('status').textContent = phase === 'prepare' ? 'Starting the engine' : 'Measuring the blur';
    else this.renderFooter();
  }

  private update(e: Entry, ev: QueueEvent): void {
    e.item = transition(e.item, ev);
    if (ev.type === 'progress') {
      const bar = e.row.querySelector('progress');
      if (bar) bar.value = e.item.progress;
      const pct = e.row.querySelector('.bt-pct');
      if (pct) pct.textContent = `${Math.round(e.item.progress * 100)}%`;
      return;
    }
    this.renderRow(e);
    this.renderFooter();
  }

  private onRowAction(ev: MouseEvent): void {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    const row = b?.closest<HTMLElement>('.bt-row');
    const e = row ? this.entries.find((x) => x.item.id === row.dataset.id) : undefined;
    if (!b || !e) return;
    switch (b.dataset.act) {
      case 'save':
        if (e.output) downloadBlob(e.output.blob, e.outName);
        break;
      case 'open':
        if (e.output) {
          const blob = e.output.blob;
          this.el.close();
          this.app.openImage(blob, e.outName).catch((err) => this.app.toast(`Couldn't open ${e.outName}: ${message(err)}`, 'error'));
        }
        break;
      case 'retry':
        this.update(e, { type: 'reset' });
        break;
      case 'remove':
        this.remove(e);
        break;
    }
  }

  private remove(e: Entry): void {
    if (e.item.status === 'running') return;
    this.entries = this.entries.filter((x) => x !== e);
    e.row.remove();
    if (e.thumb) URL.revokeObjectURL(e.thumb);
    e.thumb = null;
    e.output = null;
    if (e.source.kind === 'frame') {
      const v = e.source.video;
      if (--v.users === 0) this.releaseVideo(v);
    }
    this.renderFooter();
  }

  private clear(): void {
    if (this.running) return;
    for (const e of [...this.entries]) this.remove(e);
  }

  /* ── run ── */

  private items(): QueueItem[] {
    return this.entries.map((e) => e.item);
  }

  private nextEntry(): Entry | undefined {
    const next = nextRunnable(this.items());
    return next && this.entries.find((e) => e.item === next);
  }

  private async pixelsFor(e: Entry, signal: AbortSignal): Promise<RgbaImage> {
    if (e.source.kind === 'image') return decodeImage(e.source.file);
    const v = e.source.video;
    if (!v.reader) {
      const reader = document.createElement('video');
      this.ref('readers').append(reader);
      v.reader = reader;
      await prepareVideo(reader, v.url);
    }
    return grabFrame(v.reader, e.source.time, signal);
  }

  async run(): Promise<void> {
    if (this.running || !this.nextEntry()) return;
    this.running = true;
    const ac = new AbortController();
    this.abort = ac;
    // One snapshot for the whole run, so changing a slider mid-batch doesn't mix settings.
    const params = { ...this.app.getParams() };
    const region = this.app.getRegion();
    this.renderAll();
    this.ref('cancel').focus();
    try {
      for (let e = this.nextEntry(); e && !ac.signal.aborted; e = this.nextEntry()) {
        await this.runOne(e, params, region, ac.signal);
      }
    } finally {
      this.running = false;
      this.abort = null;
      this.renderAll();
      this.ref<HTMLButtonElement>(this.ref('run').hidden || this.ref<HTMLButtonElement>('run').disabled ? 'zip' : 'run').focus();
      const s = summarize(this.items());
      if (ac.signal.aborted) this.app.toast('Batch stopped. Resume picks up where it left off.');
      else if (!this.el.open && s.done) this.app.toast(`Batch finished: ${s.done} done${s.failed ? `, ${s.failed} failed` : ''}`, s.failed ? 'error' : 'info');
    }
  }

  private async runOne(e: Entry, params: DeblurParams, region: Rect | null, signal: AbortSignal): Promise<void> {
    const t0 = performance.now();
    this.update(e, { type: 'start' });
    try {
      let pixels: RgbaImage | null = await this.pixelsFor(e, signal);
      const r = clampRegion(region, pixels.width, pixels.height);
      if (r === 'outside') throw new Error(`The selected region lies outside this ${pixels.width} × ${pixels.height} image`);
      let neural: NeuralInfo | undefined;
      const result = await this.app.engine.deblur(pixels, params, {
        region: r ?? undefined,
        signal,
        onInfo: (i) => (neural = i),
        onPhase: (p) => this.renderPhase(p),
        onProgress: (f) => {
          if (e.item.status === 'running') this.update(e, { type: 'progress', fraction: f });
        },
      });
      pixels = null; // drop the source before encoding; only the PNG and a thumbnail stay
      const blob = await encodePng(result);
      const crc = await crc32Blob(blob);
      const thumb = await thumbnailUrl(result, 128, 88);
      if (!this.entries.includes(e)) {
        URL.revokeObjectURL(thumb);
        return;
      }
      e.output = { blob, crc, width: result.width, height: result.height, region: r, settings: params, neural };
      if (e.thumb) URL.revokeObjectURL(e.thumb);
      e.thumb = thumb;
      this.update(e, { type: 'done', ms: performance.now() - t0 });
    } catch (err) {
      const ms = performance.now() - t0;
      if (signal.aborted) this.update(e, { type: 'stop', ms });
      else this.update(e, { type: 'fail', ms, error: message(err) });
    }
  }

  /* ── output ── */

  private async downloadAll(): Promise<void> {
    const done = this.entries.filter((e) => e.output);
    if (!done.length) return;
    const zipBtn = this.ref<HTMLButtonElement>('zip');
    zipBtn.disabled = true;
    try {
      const zip = new ZipWriter();
      const files: ManifestEntry[] = [];
      for (const e of done) {
        const o = e.output!;
        await zip.addBlob(e.outName, o.blob, o.crc);
        const src = e.source;
        files.push({
          file: e.outName,
          source: src.kind === 'image' ? src.file.name : src.video.name,
          ...(src.kind === 'frame' ? { frameTime: +src.time.toFixed(6), frameIndex: src.index } : {}),
          width: o.width,
          height: o.height,
          region: o.region,
          settings: manifestSettings(o.settings),
          ...(o.neural ? { neural: o.neural } : {}),
          ms: Math.round(e.item.ms ?? 0),
        });
      }
      const failed = this.entries
        .filter((e) => e.item.status === 'failed')
        .map((e) => ({ source: e.item.name, error: e.item.error ?? '' }));
      const manifest = buildManifest(this.app.getParams(), this.app.getRegion(), files, failed);
      zip.add('manifest.json', new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
      downloadBlob(zip.finish(), `lucid-batch-${stamp(new Date())}.zip`);
    } catch (err) {
      this.app.toast(`Couldn't build the zip: ${message(err)}`, 'error');
    } finally {
      zipBtn.disabled = false;
      this.renderFooter();
    }
  }

  /* ── chrome ── */

  private renderSummary(): void {
    this.ref('summary').textContent = settingsSummary(this.app.getParams(), this.app.getRegion());
  }

  private renderAll(): void {
    for (const e of this.entries) this.renderRow(e);
    this.renderFooter();
  }

  private renderFooter(): void {
    const s = summarize(this.items());
    const runnable = s.waiting + s.stopped;
    const run = this.ref<HTMLButtonElement>('run'), zip = this.ref<HTMLButtonElement>('zip');
    this.ref('cancel').hidden = !this.running;
    run.hidden = this.running || (!runnable && s.done > 0);
    run.disabled = !runnable;
    run.textContent = s.stopped ? `Resume (${runnable} left)` : runnable && s.done ? `Run ${runnable} more` : 'Run batch';
    zip.disabled = !s.done || this.running;
    // One orange button: Run while there is something to run, then Download all.
    const zipPrimary = !runnable && s.done > 0 && !this.running;
    zip.classList.toggle('go', zipPrimary);
    run.classList.toggle('go', !zipPrimary);
    this.ref<HTMLButtonElement>('clear').disabled = this.running || !s.total;
    this.ref('empty').hidden = s.total > 0;
    this.ref('count').textContent = s.total ? String(s.total) : '';
    const parts: string[] = [];
    if (this.running) parts.push(`Rendering ${Math.min(s.total, s.done + s.failed + 1)} of ${s.total}`);
    if (s.done) parts.push(`${s.done} done`);
    if (s.failed) parts.push(`${s.failed} failed`);
    if (s.stopped) parts.push(`${s.stopped} stopped`);
    if (!this.running && s.waiting) parts.push(`${s.waiting} waiting`);
    this.ref('status').textContent = parts.join(', ');
    this.onActivity(this.running ? `${s.done + s.failed}/${s.total}` : '');
  }
}

const btn = (act: string, label: string, title: string, icon: string): string =>
  `<button type="button" class="sb flat" data-act="${act}" aria-label="${esc(label)}" title="${title}">${icon}</button>`;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const stamp = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};
