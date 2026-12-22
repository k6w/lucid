import { describe, expect, it, vi } from 'vitest';
import { createSession, type SessionDeps } from '../../src/app/session';
import type { DeblurOptions, Engine, RgbaImage } from '../../src/engine/types';
import { NEURAL_PREVIEW_MAX_SIDE, PREVIEW_MAX_SIDE } from '../../src/app/state';

const pixels = (w = 4, h = 4): RgbaImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });

function setup(engine: Partial<Engine> = {}) {
  const full: Engine = {
    deblur: vi.fn(async (img: RgbaImage) => ({ ...img, data: new Uint8ClampedArray(img.data) })),
    blur: vi.fn(async (img: RgbaImage) => img),
    estimate: vi.fn(async () => ({ kind: 'motion' as const, size: 12, angle: 30, confidence: 0.8 })),
    dispose: () => {},
    ...engine,
  };
  const deps: SessionDeps = {
    engine: full,
    decode: async () => pixels(),
    encode: async () => new Blob(['png'], { type: 'image/png' }),
    toast: vi.fn(),
    status: vi.fn(),
    debounceMs: 0,
  };
  return { session: createSession(deps), engine: full, deps };
}

const file = () => new Blob(['x'], { type: 'image/jpeg' });

describe('session', () => {
  it('estimates on upload and renders a downscaled preview', async () => {
    const { session, engine } = setup();
    const loaded = vi.fn();
    session.events.on('image:loaded', loaded);
    session.setParams({ method: 'wiener' });
    await session.openImage(file(), 'a.jpg');
    expect(loaded).toHaveBeenCalledOnce();
    expect(engine.estimate).toHaveBeenCalledOnce();
    const s = session.store.get();
    expect(s.source).toBe('Detected');
    expect(s.confidence).toBe(0.8);
    expect(s.params).toMatchObject({ size: 12, angle: 30 });
    const opts = vi.mocked(engine.deblur).mock.calls[0]?.[2] as DeblurOptions;
    expect(opts.maxSide).toBe(PREVIEW_MAX_SIDE);
    expect(s.shown?.preview).toBe(true);
    expect(s.history).toHaveLength(0);
  });

  it('uses sample presets without estimating', async () => {
    const { session, engine } = setup();
    await session.openImage(file(), 'police.jpg', { size: 26, method: 'rl' });
    expect(engine.estimate).not.toHaveBeenCalled();
    expect(session.store.get().source).toBe('Sample');
  });

  it('rejects non-images', async () => {
    const { session, deps } = setup();
    await session.openImage(new Blob(['x'], { type: 'text/plain' }), 'a.txt');
    expect(deps.toast).toHaveBeenCalledWith('That file is not an image', 'error');
    expect(session.store.get().image).toBeNull();
  });

  it('full render has no maxSide and lands in history with an event', async () => {
    const { session, engine } = setup();
    await session.openImage(file(), 'a.jpg', {});
    const done = vi.fn();
    session.events.on('render:done', done);
    await session.render(false);
    const opts = vi.mocked(engine.deblur).mock.calls.at(-1)?.[2] as DeblurOptions;
    expect(opts.maxSide).toBeUndefined();
    expect(session.store.get().history).toHaveLength(1);
    expect(done).toHaveBeenCalledOnce();
  });

  it('aborts a superseded preview and ignores its result', async () => {
    const signals: AbortSignal[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { session } = setup({
      deblur: async (img, _p, o) => {
        signals.push(o!.signal!);
        if (signals.length === 2) await gate;
        return { ...img, data: new Uint8ClampedArray(img.data.length).fill(signals.length) };
      },
    });
    await session.openImage(file(), 'a.jpg', {}); // render 1 completes
    const slow = session.render(true); // render 2 waits
    const fast = session.render(true); // render 3 supersedes it
    await fast;
    release();
    await slow;
    expect(signals[1]!.aborted).toBe(true);
    expect(session.store.get().shown?.image.data[0]).toBe(3);
  });

  it('marks hand-edited kernels as Manual and emits params:changed', async () => {
    const { session } = setup();
    await session.openImage(file(), 'a.jpg');
    const changed = vi.fn();
    session.events.on('params:changed', changed);
    session.setParams({ size: 40 });
    expect(session.store.get().source).toBe('Manual');
    expect(session.store.get().confidence).toBeNull();
    session.setParams({ method: 'tikhonov' });
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('renders only the region and composites it into the frame', async () => {
    const { session, engine } = setup({
      deblur: vi.fn(async (_img: RgbaImage, _p, o?: DeblurOptions) => {
        const r = o!.region!;
        return { width: r.width, height: r.height, data: new Uint8ClampedArray(r.width * r.height * 4).fill(7) };
      }),
    });
    await session.openImage(file(), 'a.jpg', {});
    const regionEvents = vi.fn();
    session.events.on('region:changed', regionEvents);
    session.setRegion({ x: 1, y: 1, width: 2, height: 2 });
    await session.render(false);
    const opts = vi.mocked(engine.deblur).mock.calls.at(-1)?.[2] as DeblurOptions;
    expect(opts.region).toEqual({ x: 1, y: 1, width: 2, height: 2 });
    const rec = session.store.get().history[0]!;
    expect(rec.region).toEqual({ x: 1, y: 1, width: 2, height: 2 });
    expect(rec.result.width).toBe(4);
    expect([...rec.result.data].filter((v) => v === 7)).toHaveLength(16);
    expect(regionEvents).toHaveBeenCalledWith({ x: 1, y: 1, width: 2, height: 2 });
  });
});

describe('session: stale detection', () => {
  it('a finished estimate for an old image does not clear the new image\'s detecting flag', async () => {
    const gates: (() => void)[] = [];
    const { session } = setup({
      estimate: () =>
        new Promise((resolve) => gates.push(() => resolve({ kind: 'motion', size: 10, angle: 0, confidence: 0.5 }))),
    });
    session.setParams({ method: 'wiener' });
    const first = session.openImage(file(), 'a.jpg');
    await vi.waitFor(() => expect(gates).toHaveLength(1));
    const second = session.openImage(file(), 'b.jpg');
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    gates[0]!();
    await first;
    expect(session.store.get().image?.name).toBe('b.jpg');
    expect(session.store.get().detecting).toBe(true);
    gates[1]!();
    await second;
    expect(session.store.get().detecting).toBe(false);
    expect(session.store.get().source).toBe('Detected');
  });
});

describe('session: neural engine', () => {
  const info = { scale: 0.5, backend: 'webgpu' as const, model: 'm' };
  const neural = () =>
    setup({
      deblur: vi.fn(async (img: RgbaImage, _p, o?: DeblurOptions) => {
        o?.onPhase?.({ phase: 'download', fraction: 0.42 });
        o?.onInfo?.(info);
        return { ...img, data: new Uint8ClampedArray(img.data) };
      }),
    });

  it('restores an opened image straight away, without measuring a kernel', async () => {
    const { session, engine, deps } = neural();
    await session.openImage(file(), 'a.jpg');
    expect(engine.estimate).not.toHaveBeenCalled();
    expect(vi.mocked(engine.deblur).mock.calls[0]?.[1].method).toBe('neural');
    expect((vi.mocked(engine.deblur).mock.calls[0]?.[2] as DeblurOptions).maxSide).toBe(NEURAL_PREVIEW_MAX_SIDE);
    expect(session.store.get().shown?.neural).toEqual(info);
    expect(deps.status).toHaveBeenCalledWith('Downloading the model, once 42%', true);
    expect(deps.status).toHaveBeenLastCalledWith(expect.stringMatching(/^Preview · Long blur · /));
  });

  it('records how a full render was made', async () => {
    const { session } = neural();
    await session.openImage(file(), 'a.jpg');
    await session.render(false);
    expect(session.store.get().history[0]?.neural).toEqual(info);
  });

  it('measures the kernel on the first switch to a classical engine only', async () => {
    const { session, engine } = neural();
    await session.openImage(file(), 'a.jpg');
    session.setParams({ method: 'rl' });
    await vi.waitFor(() => expect(session.store.get().source).toBe('Detected'));
    expect(session.store.get().params).toMatchObject({ method: 'rl', size: 12, angle: 30 });
    session.setParams({ method: 'neural' });
    session.setParams({ method: 'wiener' });
    await new Promise((r) => setTimeout(r, 5));
    expect(engine.estimate).toHaveBeenCalledOnce();
  });

  it('keeps a kernel that came with a preset', async () => {
    const { session, engine } = neural();
    await session.openImage(file(), 'police.jpg', { method: 'neural', size: 26, angle: 4 });
    session.setParams({ method: 'rl' });
    await new Promise((r) => setTimeout(r, 5));
    expect(engine.estimate).not.toHaveBeenCalled();
    expect(session.store.get().params).toMatchObject({ size: 26, angle: 4 });
  });
});
