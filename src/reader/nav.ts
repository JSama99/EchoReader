import type { Ref } from 'react';

/**
 * Imperative navigation a reader exposes to the reader screen, used by the
 * keyboard, the progress scrubber and the chrome buttons. Readers that own
 * their scroll position (Scroll, Pages) implement it; Sigil View is driven by
 * the screen's `step` state directly.
 */
export type ReaderNav = {
  /** Move one page (Pages) or one screen (Scroll). Returns false at either end. */
  turn(dir: 1 | -1): boolean;
  /** Jump to the top of a page (0-based). */
  goTo(page: number): void;
};

export type ReaderNavRef = Ref<ReaderNav>;
