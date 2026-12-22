import { describe, expect, it, vi } from 'vitest';
import { createSession, type SessionDeps } from '../../src/app/session';
import type { DeblurOptions, DeblurParams, Engine, Estimate, RgbaImage } from '../../src/engine/types';

const pixels = (w = 4, h = 4): RgbaImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const file = () => new Blob(['x'], { type: 'image/jpeg' });
const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

/** An engine whose full renders wait until the test releases them, and report progress on demand. */
function gatedEngine(estimate: Partial<Estimate> = {}) {
  const full: { opts: DeblurOptions; release: () => void }[] = [];
  let n = 0;
  const engine: Engine = {
    deblur: vi.fn((img: RgbaImage, _p: DeblurParams, o: DeblurOptions = {}) => {
      const tag = ++n;
      const result = { ...img, data: new Uint8ClampedArray(img.data.length).fill(tag) };
      if (o.maxSide) return Promise.resolve(result); // previews finish at once
      return new Promise<RgbaImage>((resolve, reject) => {
        o.signal?.addEventListener('abort', () => reject(abortError()));
        full.push({ opts: o, release: () => resolve(result) });
      });
    }),
    blur: vi.fn(async (img: RgbaImage) => img),
    estimate: vi.fn(async () => ({ kind: 'motion' as const, size: 12, angle: 30, confidence: 0.8, ...estimate })),
    dispose: () => {},
  };
  return { engine, full };
}

function setup(estimate?: Partial<Estimate>) {
  const { engine, full } = gatedEngine(estimate);
  let clock = 1000;
  const status = vi.fn();
  const deps: SessionDeps = {
    engine,
    decode: async () => pixels(),
    encode: async () => new Blob(['png'], { type: 'image/png' }),
    toast: vi.fn(),
    status,
    now: () => clock,
    debounceMs: 0,
  };
  return { session: createSession(deps), engine, full, status, tick: (ms: number) => (clock += ms) };
}

describe('full render progress', () => {
  it('goes idle → running → done, with progress that only moves forward', async () => {
    const { session, full, tick } = setup();
    await session.openImage(file(), 'a.jpg', {});
    expect(session.store.get().job).toBeNull();

    const done = session.render(false);
    expect(session.store.get().job).toEqual({ fraction: 0, startedAt: 1000 });
    tick(500);
    full[0]!.opts.onProgress!(0.4);
    expect(session.store.get().job?.fraction).toBe(0.4);
    full[0]!.opts.onProgress!(0.3); // a late report from another tile
    expect(session.store.get().job?.fraction).toBe(0.4);
    full[0]!.opts.onProgress!(7); // out of range is clamped
    expect(session.store.get().job?.fraction).toBe(1);

    full[0]!.release();
    await done;
    expect(session.store.get().job).toBeNull();
    expect(session.store.get().history).toHaveLength(1);
  });

  it('previews never create a job', async () => {
    const { session } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const seen: unknown[] = [];
    session.store.subscribe((s) => seen.push(s.job));
    await session.render(true);
    expect(seen.every((j) => j === null)).toBe(true);
  });

  it('cancel stops the render and leaves the previous result on screen', async () => {
    const { session, full, status } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const before = session.store.get().shown;
    expect(before?.preview).toBe(true);

    const done = session.render(false);
    full[0]!.opts.onProgress!(0.5);
    expect(session.cancelRender()).toBe(true);
    expect(full[0]!.opts.signal!.aborted).toBe(true);
    expect(session.store.get().job).toBeNull();
    await done;

    expect(session.store.get().shown).toBe(before);
    expect(session.store.get().history).toHaveLength(0);
    expect(status).toHaveBeenLastCalledWith('Render cancelled');
  });

  it('progress after cancel is ignored', async () => {
    const { session, full } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const done = session.render(false);
    session.cancelRender();
    full[0]!.opts.onProgress!(0.9);
    expect(session.store.get().job).toBeNull();
    await done;
  });

  it('cancel with nothing running does nothing', async () => {
    const { session, status } = setup();
    await session.openImage(file(), 'a.jpg', {});
    status.mockClear();
    expect(session.cancelRender()).toBe(false);
    expect(status).not.toHaveBeenCalled();
  });

  it('a new image ends the running job', async () => {
    const { session } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const done = session.render(false);
    await session.openImage(file(), 'b.jpg', {});
    expect(session.store.get().job).toBeNull();
    await done;
  });
});

describe('live preview during a full render', () => {
  const previews = (engine: Engine) => vi.mocked(engine.deblur).mock.calls.filter((c) => c[2]?.maxSide);

  it('holds previews until the render finishes, then previews the latest settings', async () => {
    const { session, engine, full } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const before = previews(engine).length;
    const done = session.render(false);
    session.setParams({ size: 20 });
    session.setParams({ size: 22 });
    await new Promise((r) => setTimeout(r, 5));
    expect(full[0]!.opts.signal!.aborted).toBe(false);
    expect(session.store.get().job).not.toBeNull();
    expect(previews(engine)).toHaveLength(before);

    full[0]!.release();
    await done;
    expect(session.store.get().history).toHaveLength(1);
    await vi.waitFor(() => expect(previews(engine)).toHaveLength(before + 1));
    expect(previews(engine).at(-1)![1]).toMatchObject({ size: 22 });
  });

  it('previews the latest settings after a cancel too', async () => {
    const { session, engine } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const before = previews(engine).length;
    const done = session.render(false);
    session.setParams({ sharpen: 50 });
    session.cancelRender();
    await done;
    await vi.waitFor(() => expect(previews(engine)).toHaveLength(before + 1));
    expect(previews(engine).at(-1)![1]).toMatchObject({ sharpen: 50 });
  });

  it('nothing extra renders when settings did not change during the job', async () => {
    const { session, engine, full } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const before = previews(engine).length;
    const done = session.render(false);
    full[0]!.release();
    await done;
    await new Promise((r) => setTimeout(r, 5));
    expect(previews(engine)).toHaveLength(before);
  });
});

describe('low-confidence detection', () => {
  it('a sharp image keeps its kernel, renders nothing and says so', async () => {
    const { session, engine, status } = setup({ confidence: 0.05, size: 3, angle: 80 });
    session.setParams({ method: 'wiener', size: 20, angle: 10 });
    await session.openImage(file(), 'sharp.jpg');
    const s = session.store.get();
    expect(engine.estimate).toHaveBeenCalledOnce();
    expect(engine.deblur).not.toHaveBeenCalled();
    expect(s.noBlur).toBe(true);
    expect(s.shown).toBeNull();
    expect(s.params).toMatchObject({ size: 20, angle: 10 });
    expect(s.source).toBe('No blur');
    expect(s.confidence).toBe(0.05);
    expect(status).toHaveBeenLastCalledWith('No clear blur found');
  });

  it('engine-only changes stay idle; setting the blur by hand renders again', async () => {
    const { session, engine } = setup({ confidence: 0.1 });
    session.setParams({ method: 'wiener' });
    await session.openImage(file(), 'sharp.jpg');
    session.setParams({ method: 'tikhonov' });
    session.setLive(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(engine.deblur).not.toHaveBeenCalled();

    session.setParams({ size: 9 });
    expect(session.store.get().noBlur).toBe(false);
    expect(session.store.get().source).toBe('Manual');
    await vi.waitFor(() => expect(engine.deblur).toHaveBeenCalledOnce());
  });

  it('confidence at the threshold is applied as usual', async () => {
    const { session, engine } = setup({ confidence: 0.2 });
    session.setParams({ method: 'wiener' });
    await session.openImage(file(), 'a.jpg');
    expect(session.store.get().noBlur).toBe(false);
    expect(session.store.get().source).toBe('Detected');
    expect(engine.deblur).toHaveBeenCalledOnce();
  });
});

describe('reset settings', () => {
  it('restores the defaults and keeps the engine and the kernel', async () => {
    const { session } = setup();
    session.setParams({ method: 'rl', iterations: 90, sharpen: 40, strength: 0.1, size: 33, angle: -20 });
    session.resetSettings();
    expect(session.store.get().params).toEqual({
      kind: 'motion', size: 33, angle: -20, method: 'rl', scale: 0, strength: 0.01, iterations: 30, sharpen: 0,
    });
  });
});
