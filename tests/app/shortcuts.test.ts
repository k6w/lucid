import { describe, expect, it } from 'vitest';
import { SHORTCUTS, shortcutFor } from '../../src/app/shortcuts';

describe('shortcut map', () => {
  it('maps the studio keys', () => {
    expect(shortcutFor({ key: ' ', code: 'Space' })).toBe('hold-original');
    expect(shortcutFor({ key: 'f' })).toBe('fit');
    expect(shortcutFor({ key: 'F' })).toBe('fit');
    expect(shortcutFor({ key: '1' })).toBe('actual-size');
    expect(shortcutFor({ key: 'r' })).toBe('region');
    expect(shortcutFor({ key: 'Escape' })).toBe('escape');
    expect(shortcutFor({ key: '?' })).toBe('help');
    expect(shortcutFor({ key: 'ArrowLeft' })).toBe('nudge');
    expect(shortcutFor({ key: 'x' })).toBeNull();
  });

  it('leaves modifier chords to the browser', () => {
    expect(shortcutFor({ key: 'f', ctrlKey: true })).toBeNull();
    expect(shortcutFor({ key: '1', metaKey: true })).toBeNull();
    expect(shortcutFor({ key: '?', altKey: true })).toBeNull();
  });

  it('the sheet lists every action exactly once', () => {
    const actions = SHORTCUTS.map((s) => s.action);
    expect(new Set(actions).size).toBe(actions.length);
    expect(actions.sort()).toEqual(['actual-size', 'escape', 'fit', 'help', 'hold-original', 'nudge', 'region']);
    for (const s of SHORTCUTS) {
      expect(s.keys.length).toBeGreaterThan(0);
      expect(s.label).not.toBe('');
    }
  });

  it('every key on the sheet resolves to its own action', () => {
    const named: Record<string, string> = { Space: ' ', Esc: 'Escape', '←': 'ArrowLeft', '↑': 'ArrowUp', '→': 'ArrowRight', '↓': 'ArrowDown' };
    for (const s of SHORTCUTS) for (const k of s.keys) expect(shortcutFor({ key: named[k] ?? k })).toBe(s.action);
  });
});
