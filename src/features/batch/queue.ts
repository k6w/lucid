/** Queue item state machine. Pure; the UI renders whatever these functions return. */

export type ItemStatus = 'waiting' | 'running' | 'done' | 'failed' | 'stopped';

export interface QueueItem {
  id: string;
  name: string;
  status: ItemStatus;
  /** 0..1 while running. */
  progress: number;
  /** Milliseconds spent on the last attempt (done, failed or stopped). */
  ms: number | null;
  error: string | null;
}

export type QueueEvent =
  | { type: 'start' }
  | { type: 'progress'; fraction: number }
  | { type: 'done'; ms: number }
  | { type: 'fail'; ms: number; error: string }
  | { type: 'stop'; ms: number }
  | { type: 'reset' };

export function createItem(id: string, name: string): QueueItem {
  return { id, name, status: 'waiting', progress: 0, ms: null, error: null };
}

const allowed: Record<QueueEvent['type'], readonly ItemStatus[]> = {
  start: ['waiting', 'stopped'],
  progress: ['running'],
  done: ['running'],
  fail: ['running', 'waiting', 'stopped'],
  stop: ['running'],
  reset: ['failed', 'stopped', 'done'],
};

/** Applies one event. Throws on an event the current status can't take. */
export function transition(item: QueueItem, event: QueueEvent): QueueItem {
  if (!allowed[event.type].includes(item.status)) {
    throw new Error(`Can't ${event.type} an item that is ${item.status}`);
  }
  switch (event.type) {
    case 'start':
      return { ...item, status: 'running', progress: 0, ms: null, error: null };
    case 'progress':
      return { ...item, progress: Math.min(1, Math.max(item.progress, event.fraction)) };
    case 'done':
      return { ...item, status: 'done', progress: 1, ms: event.ms, error: null };
    case 'fail':
      return { ...item, status: 'failed', ms: event.ms, error: event.error };
    case 'stop':
      return { ...item, status: 'stopped', progress: 0, ms: event.ms };
    case 'reset':
      return { ...item, status: 'waiting', progress: 0, ms: null, error: null };
  }
}

/** The next item a run should take: waiting or stopped, in list order. */
export const nextRunnable = (items: readonly QueueItem[]): QueueItem | undefined =>
  items.find((i) => i.status === 'waiting' || i.status === 'stopped');

export interface QueueSummary {
  total: number;
  waiting: number;
  running: number;
  done: number;
  failed: number;
  stopped: number;
}

export function summarize(items: readonly QueueItem[]): QueueSummary {
  const s: QueueSummary = { total: items.length, waiting: 0, running: 0, done: 0, failed: 0, stopped: 0 };
  for (const i of items) s[i.status]++;
  return s;
}

/** Elapsed-time label: "840 ms", "3.2 s", "1 m 05 s". */
export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m} m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')} s`;
}
