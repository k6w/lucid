/**
 * The studio's keyboard shortcuts: one list that drives both the key handling in the shell
 * and the "?" sheet, so the sheet cannot drift from what the keys do.
 * Region (R, arrows, Esc) is handled by the region feature; it is listed here so the sheet is complete.
 */

export type ShortcutAction = 'hold-original' | 'fit' | 'actual-size' | 'region' | 'nudge' | 'escape' | 'help';

export interface Shortcut {
  action: ShortcutAction;
  /** Keys as shown on the sheet, one <kbd> each. */
  keys: readonly string[];
  label: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { action: 'hold-original', keys: ['Space'], label: 'Hold to show the original' },
  { action: 'fit', keys: ['F'], label: 'Fit the image to the window' },
  { action: 'actual-size', keys: ['1'], label: 'Actual pixels (100%)' },
  { action: 'region', keys: ['R'], label: 'Draw a region to deblur just that area' },
  { action: 'nudge', keys: ['←', '↑', '→', '↓'], label: 'Move the region, compare divider or angle dial; hold Shift for bigger steps' },
  { action: 'escape', keys: ['Esc'], label: 'Cancel a full render, clear the region, close a menu' },
  { action: 'help', keys: ['?'], label: 'Show this list' },
];

export interface KeyLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/**
 * The shell-level action for a key press, or null. Modifier chords are left to the browser.
 * Shift is allowed because "?" needs it on most layouts.
 */
export function shortcutFor(e: KeyLike): ShortcutAction | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.code === 'Space' || e.key === ' ') return 'hold-original';
  switch (e.key) {
    case 'f':
    case 'F':
      return 'fit';
    case '1':
      return 'actual-size';
    case 'r':
    case 'R':
      return 'region';
    case 'Escape':
      return 'escape';
    case '?':
      return 'help';
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown':
      return 'nudge';
    default:
      return null;
  }
}
