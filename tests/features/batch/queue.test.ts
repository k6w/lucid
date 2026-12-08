import { describe, expect, it } from 'vitest';
import { createItem, formatMs, nextRunnable, summarize, transition } from '../../../src/features/batch/queue';

describe('queue transitions', () => {
  it('runs an item through to done', () => {
    let i = createItem('1', 'a.jpg');
    expect(i.status).toBe('waiting');
    i = transition(i, { type: 'start' });
    expect(i.status).toBe('running');
    i = transition(i, { type: 'progress', fraction: 0.4 });
    i = transition(i, { type: 'progress', fraction: 0.2 });
    expect(i.progress).toBe(0.4);
    i = transition(i, { type: 'progress', fraction: 3 });
    expect(i.progress).toBe(1);
    i = transition(i, { type: 'done', ms: 1200 });
    expect(i).toMatchObject({ status: 'done', progress: 1, ms: 1200, error: null });
  });

  it('records failures with their message and time', () => {
    const i = transition(transition(createItem('1', 'a'), { type: 'start' }), { type: 'fail', ms: 5, error: 'bad file' });
    expect(i).toMatchObject({ status: 'failed', error: 'bad file', ms: 5 });
    expect(transition(i, { type: 'reset' })).toMatchObject({ status: 'waiting', error: null, ms: null });
  });

  it('stops a running item so it can be resumed', () => {
    let i = transition(createItem('1', 'a'), { type: 'start' });
    i = transition(i, { type: 'progress', fraction: 0.5 });
    i = transition(i, { type: 'stop', ms: 30 });
    expect(i).toMatchObject({ status: 'stopped', progress: 0 });
    expect(transition(i, { type: 'start' }).status).toBe('running');
  });

  it('rejects impossible transitions', () => {
    const waiting = createItem('1', 'a');
    expect(() => transition(waiting, { type: 'done', ms: 1 })).toThrow(/waiting/);
    expect(() => transition(waiting, { type: 'progress', fraction: 1 })).toThrow();
    expect(() => transition(waiting, { type: 'stop', ms: 1 })).toThrow();
    const done = transition(transition(waiting, { type: 'start' }), { type: 'done', ms: 1 });
    expect(() => transition(done, { type: 'start' })).toThrow();
  });

  it('does not mutate the input', () => {
    const i = createItem('1', 'a');
    transition(i, { type: 'start' });
    expect(i.status).toBe('waiting');
  });
});

describe('queue helpers', () => {
  const run = (id: string) => transition(createItem(id, id), { type: 'start' });
  const items = [
    transition(run('a'), { type: 'done', ms: 1 }),
    transition(run('b'), { type: 'fail', ms: 1, error: 'x' }),
    createItem('c', 'c'),
    transition(run('d'), { type: 'stop', ms: 1 }),
  ];

  it('skips done and failed items when picking the next one', () => {
    expect(nextRunnable(items)?.id).toBe('c');
    expect(nextRunnable([items[0]!, items[1]!, items[3]!])?.id).toBe('d');
    expect(nextRunnable(items.slice(0, 2))).toBeUndefined();
  });

  it('counts by status', () => {
    expect(summarize(items)).toEqual({ total: 4, waiting: 1, running: 0, done: 1, failed: 1, stopped: 1 });
  });

  it('formats elapsed time', () => {
    expect(formatMs(840)).toBe('840 ms');
    expect(formatMs(3240)).toBe('3.2 s');
    expect(formatMs(65_000)).toBe('1 m 05 s');
  });
});
