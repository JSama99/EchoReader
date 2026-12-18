import type { ReadingDirection, ReadingMode } from './types';

/**
 * Reader navigation rules shared by the keyboard, the progress scrubber and
 * the chrome buttons. Pure, so every mode and direction is tested.
 */

export type NavAction = 'next' | 'prev' | 'first' | 'last' | 'close' | 'menu';

export type KeyInput = {
  key: string;
  shift?: boolean;
  /** Ctrl, Cmd or Alt held: leave the key to the browser or OS. */
  modifier?: boolean;
  /** Focus is on a button or link: Space and Enter activate it, not the reader. */
  onControl?: boolean;
  mode: ReadingMode;
  direction: ReadingDirection;
};

/**
 * Map a keyboard key to a reader action, or null to let the platform handle
 * it. Left/right follow the reading direction (right-to-left books advance
 * with the left arrow, like turning a printed manga). In Scroll mode the
 * up/down arrows keep their native line-by-line scrolling.
 */
export function keyAction({ key, shift = false, modifier = false, onControl = false, mode, direction }: KeyInput): NavAction | null {
  if (modifier) return null;
  if (onControl && (key === ' ' || key === 'Spacebar' || key === 'Enter')) return null;
  const rtl = direction === 'rtl';
  switch (key) {
    case 'ArrowRight':
      return rtl ? 'prev' : 'next';
    case 'ArrowLeft':
      return rtl ? 'next' : 'prev';
    case 'ArrowDown':
      return mode === 'scroll' ? null : 'next';
    case 'ArrowUp':
      return mode === 'scroll' ? null : 'prev';
    case 'PageDown':
      return 'next';
    case 'PageUp':
      return 'prev';
    case ' ':
    case 'Spacebar':
      return shift ? 'prev' : 'next';
    case 'Home':
      return 'first';
    case 'End':
      return 'last';
    case 'Escape':
    case 'Esc':
      return 'close';
    case 'm':
    case 'M':
      return 'menu';
    default:
      return null;
  }
}

/**
 * The page a seek lands on. `fraction` is where the reader touched the
 * progress bar (0 = start). The bar spans the whole chapter, but a preview
 * can only seek within its readable pages.
 */
export function seekPage(fraction: number, totalPages: number, readablePages: number): number {
  if (totalPages <= 0 || readablePages <= 0) return 0;
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const page = Math.min(totalPages - 1, Math.floor(f * totalPages));
  return Math.min(page, readablePages - 1);
}

/** Fraction along the progress bar (which always fills left to right) for a touch. */
export function barFraction(x: number, width: number): number {
  if (width <= 0 || !Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x / width));
}
