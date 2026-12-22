import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeElement {
  constructor(private readonly sample = false) {}
  closest = () => (this.sample ? this : null);
}
class FakeWorker extends EventTarget {
  constructor(public state: string) {
    super();
  }
  become(state: string) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

let reload: ReturnType<typeof vi.fn<() => void>>;
let stored: Map<string, string>;
let where: { hash: string; reload: () => void };

/** A registration whose update check finds `next` installing. */
const registration = (next: FakeWorker | null = null) =>
  ({ update: async () => {}, installing: next, waiting: null }) as unknown as ServiceWorkerRegistration;
const event = (type: string, target: unknown = new FakeElement()) => ({ type, target }) as unknown as Event;
/** Fresh each time: the module remembers whether the studio was used. */
const load = () => import('../../src/pwa/register');

beforeEach(() => {
  vi.resetModules();
  reload = vi.fn<() => void>();
  stored = new Map();
  where = { hash: '', reload };
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('window', { crossOriginIsolated: false });
  vi.stubGlobal('location', where);
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v) });
  vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve() } });
});
afterEach(() => vi.unstubAllGlobals());

describe('the one reload that gets CPU threads', () => {
  it('happens once', async () => {
    const { isolateForThreads } = await load();
    await isolateForThreads(registration());
    await isolateForThreads(registration());
    expect(reload).toHaveBeenCalledOnce();
  });

  it('waits for a newer worker instead of reloading under the one from an older deploy', async () => {
    const { isolateForThreads } = await load();
    const next = new FakeWorker('installing');
    const done = isolateForThreads(registration(next));
    await new Promise((r) => setTimeout(r));
    next.become('installed');
    await new Promise((r) => setTimeout(r));
    expect(reload).not.toHaveBeenCalled();
    expect(stored.size).toBe(0);
    next.become('activated');
    await done;
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each([
    ['a sample was clicked', '', event('click', new FakeElement(true))],
    ['the file picker was opened', '', event('click', new FakeElement(true))],
    ['an image was dropped on the landing page', '', event('drop')],
    ['anything was clicked in the studio', '#/studio', event('click')],
  ])('does not happen once %s, even after leaving the studio', async (_name, hash, e) => {
    const { isolateForThreads, noteUse } = await load();
    where.hash = hash;
    noteUse(e);
    where.hash = '';
    await isolateForThreads(registration());
    expect(reload).not.toHaveBeenCalled();
  });

  it('still happens after a click that only opened the studio', async () => {
    const { isolateForThreads, noteUse } = await load();
    noteUse(event('click'));
    where.hash = '#/studio';
    await isolateForThreads(registration());
    expect(reload).toHaveBeenCalledOnce();
  });

  it.each([[false, 0], [true, 1]])('treats a software GPU (%s) like none', async (isFallbackAdapter, reloads) => {
    vi.stubGlobal('navigator', { serviceWorker: { ready: Promise.resolve() }, gpu: { requestAdapter: async () => ({ info: { isFallbackAdapter } }) } });
    const { isolateForThreads } = await load();
    await isolateForThreads(registration());
    expect(reload).toHaveBeenCalledTimes(reloads);
  });
});
