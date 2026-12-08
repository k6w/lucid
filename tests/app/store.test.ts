import { describe, expect, it, vi } from 'vitest';
import { createEmitter, createStore } from '../../src/app/store';

describe('createEmitter', () => {
  type E = { a: number; b: string };

  it('delivers payloads to handlers of that event only', () => {
    const em = createEmitter<E>();
    const a = vi.fn(), b = vi.fn();
    em.on('a', a);
    em.on('b', b);
    em.emit('a', 3);
    expect(a).toHaveBeenCalledWith(3);
    expect(b).not.toHaveBeenCalled();
  });

  it('unsubscribes', () => {
    const em = createEmitter<E>();
    const a = vi.fn();
    const off = em.on('a', a);
    off();
    em.emit('a', 1);
    expect(a).not.toHaveBeenCalled();
  });

  it('keeps going when a handler throws or unsubscribes mid-emit', () => {
    const errors: unknown[] = [];
    const em = createEmitter<E>((e) => errors.push(e));
    const second = vi.fn();
    const off = em.on('a', () => {
      off();
      throw new Error('boom');
    });
    em.on('a', second);
    em.emit('a', 1);
    expect(second).toHaveBeenCalledOnce();
    expect(errors).toHaveLength(1);
  });
});

describe('createStore', () => {
  it('merges patches and reports only changed keys', () => {
    const store = createStore({ x: 1, y: 'a' });
    const seen: string[][] = [];
    store.subscribe((_, changed) => seen.push([...changed] as string[]));
    store.set({ x: 1 });
    store.set({ x: 2, y: 'a' });
    expect(store.get()).toEqual({ x: 2, y: 'a' });
    expect(seen).toEqual([['x']]);
  });

  it('replaces the state object so references can be compared', () => {
    const store = createStore({ x: 1 });
    const before = store.get();
    store.set({ x: 2 });
    expect(store.get()).not.toBe(before);
    expect(before.x).toBe(1);
  });
});
