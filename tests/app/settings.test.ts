import { describe, expect, it } from 'vitest';
import { isDefaultSettings, loadSettings, parseSettings, pickSettings, saveSettings, SETTINGS_KEY, type KeyValueStore } from '../../src/app/settings';
import { DEFAULT_PARAMS } from '../../src/engine/types';

const memory = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('settings persistence', () => {
  it('round-trips the engine settings and nothing else', () => {
    const store = memory();
    const params = { ...DEFAULT_PARAMS, method: 'rl' as const, iterations: 70, sharpen: 25, size: 40, angle: 12 };
    saveSettings(store, pickSettings(params, false));
    const raw = JSON.parse(store.data.get(SETTINGS_KEY)!);
    expect(Object.keys(raw).sort()).toEqual(['iterations', 'live', 'method', 'scale', 'sharpen', 'strength']);
    expect(loadSettings(store)).toEqual({ method: 'rl', scale: 0, strength: 0.01, iterations: 70, sharpen: 25, live: false });
  });

  it('drops junk, unknown methods and out-of-range values', () => {
    expect(parseSettings('not json')).toEqual({});
    expect(parseSettings('null')).toEqual({});
    expect(parseSettings('[1,2]')).toEqual({});
    expect(parseSettings(JSON.stringify({ method: 'magic', scale: 0.6, strength: -1, iterations: 'x', live: 'yes', image: 'data:...' }))).toEqual({});
    expect(parseSettings(JSON.stringify({ iterations: 9999, sharpen: -5, strength: 50 }))).toEqual({ iterations: 150, sharpen: 0, strength: 1 });
  });

  it('survives storage that throws', () => {
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(loadSettings(broken)).toEqual({});
    expect(() => saveSettings(broken, pickSettings(DEFAULT_PARAMS, true))).not.toThrow();
    expect(loadSettings(null)).toEqual({});
  });

  it('knows when the settings are already the defaults', () => {
    expect(isDefaultSettings(DEFAULT_PARAMS)).toBe(true);
    expect(isDefaultSettings({ ...DEFAULT_PARAMS, size: 50 })).toBe(true);
    expect(isDefaultSettings({ ...DEFAULT_PARAMS, method: 'rl' })).toBe(true);
    expect(isDefaultSettings({ ...DEFAULT_PARAMS, scale: 0.5 })).toBe(false);
    expect(isDefaultSettings({ ...DEFAULT_PARAMS, sharpen: 5 })).toBe(false);
  });
});
