import { DEFAULT_PARAMS, type DeblurParams, type Method } from '../engine/types';
import { LIMITS, clamp, isScale } from './state';

/**
 * The engine settings remembered between visits. Only these numbers and flags are stored;
 * never images, file names or the kernel (which belongs to one photograph).
 */
export interface SavedSettings {
  method: Method;
  strength: number;
  iterations: number;
  scale: number;
  sharpen: number;
  live: boolean;
}

// v2: the neural engine became the default; a v1 record would pin returning visitors to Wiener.
export const SETTINGS_KEY = 'lucid.settings.v2';

/** The part of Storage this module needs, so tests can pass a plain object. */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

const METHODS: readonly Method[] = ['neural', 'wiener', 'rl', 'tikhonov'];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates whatever was stored; unknown or out-of-range fields are dropped, not trusted. */
export function parseSettings(raw: string | null): Partial<SavedSettings> {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== 'object') return {};
  const d = data as Record<string, unknown>;
  const out: Partial<SavedSettings> = {};
  if (typeof d.method === 'string' && (METHODS as readonly string[]).includes(d.method)) out.method = d.method as Method;
  if (num(d.strength) && d.strength > 0) out.strength = clamp(d.strength, 10 ** LIMITS.strengthLog[0], 10 ** LIMITS.strengthLog[1]);
  if (num(d.iterations)) out.iterations = Math.round(clamp(d.iterations, LIMITS.iterations[0], LIMITS.iterations[1]));
  if (num(d.scale) && isScale(d.scale)) out.scale = d.scale;
  if (num(d.sharpen)) out.sharpen = clamp(d.sharpen, LIMITS.sharpen[0], LIMITS.sharpen[1]);
  if (typeof d.live === 'boolean') out.live = d.live;
  return out;
}

export function pickSettings(params: DeblurParams, live: boolean): SavedSettings {
  return { method: params.method, strength: params.strength, iterations: params.iterations, scale: params.scale, sharpen: params.sharpen, live };
}

export function loadSettings(store: KeyValueStore | null): Partial<SavedSettings> {
  try {
    return parseSettings(store?.getItem(SETTINGS_KEY) ?? null);
  } catch {
    // Storage can throw when blocked (private mode, sandboxed frames).
    return {};
  }
}

export function saveSettings(store: KeyValueStore | null, settings: SavedSettings): void {
  try {
    store?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Full or blocked storage is not worth interrupting the user for.
  }
}

/** True when the settings, whichever engine is chosen, equal the defaults (the Reset control has nothing to do). */
export const isDefaultSettings = (p: DeblurParams): boolean =>
  p.strength === DEFAULT_PARAMS.strength &&
  p.iterations === DEFAULT_PARAMS.iterations &&
  p.scale === DEFAULT_PARAMS.scale &&
  p.sharpen === DEFAULT_PARAMS.sharpen;

/** localStorage when it exists and is usable. */
export function browserStorage(): KeyValueStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
