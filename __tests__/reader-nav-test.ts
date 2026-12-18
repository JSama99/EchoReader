import { pageLabel, panelLabel, spreadLabel } from '@/domain/a11y';
import { barFraction, keyAction, seekPage } from '@/domain/reader-nav';
import { upNext, type UpNextLookup } from '@/domain/up-next';

describe('upNext', () => {
  const ids = ['prologue', 'ch1', 'ch2', 'ch3'];
  const table: Record<string, { pageCount: number; canOpen: boolean }> = {
    prologue: { pageCount: 6, canOpen: true },
    ch1: { pageCount: 14, canOpen: true },
    ch2: { pageCount: 0, canOpen: false },
    ch3: { pageCount: 20, canOpen: false },
  };
  const lookup: UpNextLookup = (id) => table[id];

  it('offers the next chapter to read when it can be opened', () => {
    expect(upNext(ids, 'prologue', lookup)).toEqual({ kind: 'read', chapterId: 'ch1' });
  });

  it('says "coming soon" when the next chapter has no released pages', () => {
    expect(upNext(ids, 'ch1', lookup)).toEqual({ kind: 'soon', chapterId: 'ch2' });
  });

  it('sends locked chapters to their editions', () => {
    expect(upNext(['a', 'ch3'], 'a', lookup)).toEqual({ kind: 'editions', chapterId: 'ch3' });
  });

  it('opens a preview-able chapter for reading (the reader shows the preview end)', () => {
    const preview: UpNextLookup = (id) => (id === 'b' ? { pageCount: 20, canOpen: true } : undefined);
    expect(upNext(['a', 'b'], 'a', preview)).toEqual({ kind: 'read', chapterId: 'b' });
  });

  it('skips chapters the catalog no longer knows', () => {
    const gone: UpNextLookup = (id) => (id === 'ch1' ? undefined : table[id]);
    expect(upNext(ids, 'prologue', gone)).toEqual({ kind: 'soon', chapterId: 'ch2' });
  });

  it('returns none at the end of a series, for unknown chapters, and for one-off imports', () => {
    expect(upNext(ids, 'ch3', lookup)).toEqual({ kind: 'none' });
    expect(upNext(ids, 'missing', lookup)).toEqual({ kind: 'none' });
    expect(upNext(['local:abc'], 'local:abc', () => undefined)).toEqual({ kind: 'none' });
  });
});

describe('keyAction', () => {
  const ltr = { mode: 'pages' as const, direction: 'ltr' as const };
  const rtl = { mode: 'pages' as const, direction: 'rtl' as const };

  it('turns with the arrows in reading direction', () => {
    expect(keyAction({ key: 'ArrowRight', ...ltr })).toBe('next');
    expect(keyAction({ key: 'ArrowLeft', ...ltr })).toBe('prev');
    expect(keyAction({ key: 'ArrowRight', ...rtl })).toBe('prev');
    expect(keyAction({ key: 'ArrowLeft', ...rtl })).toBe('next');
  });

  it('pages with space, shift+space and page keys; jumps with Home/End', () => {
    expect(keyAction({ key: ' ', ...ltr })).toBe('next');
    expect(keyAction({ key: ' ', shift: true, ...ltr })).toBe('prev');
    expect(keyAction({ key: 'PageDown', ...rtl })).toBe('next');
    expect(keyAction({ key: 'PageUp', ...rtl })).toBe('prev');
    expect(keyAction({ key: 'Home', ...ltr })).toBe('first');
    expect(keyAction({ key: 'End', ...ltr })).toBe('last');
  });

  it('keeps native up/down scrolling in Scroll mode only', () => {
    expect(keyAction({ key: 'ArrowDown', mode: 'scroll', direction: 'ltr' })).toBeNull();
    expect(keyAction({ key: 'ArrowUp', mode: 'scroll', direction: 'ltr' })).toBeNull();
    expect(keyAction({ key: 'ArrowDown', mode: 'sigil', direction: 'ltr' })).toBe('next');
    expect(keyAction({ key: 'ArrowUp', ...ltr })).toBe('prev');
  });

  it('leaves Space and Enter to a focused button or link (PR #3 review), but still turns with arrows', () => {
    expect(keyAction({ key: ' ', onControl: true, ...ltr })).toBeNull();
    expect(keyAction({ key: ' ', shift: true, onControl: true, ...ltr })).toBeNull();
    expect(keyAction({ key: 'Enter', onControl: true, ...ltr })).toBeNull();
    expect(keyAction({ key: 'ArrowRight', onControl: true, ...ltr })).toBe('next');
    expect(keyAction({ key: 'Escape', onControl: true, ...ltr })).toBe('close');
  });

  it('closes with Escape, toggles the menu with M, and ignores modified keys', () => {
    expect(keyAction({ key: 'Escape', ...ltr })).toBe('close');
    expect(keyAction({ key: 'm', ...ltr })).toBe('menu');
    expect(keyAction({ key: 'ArrowRight', modifier: true, ...ltr })).toBeNull();
    expect(keyAction({ key: 'r', modifier: true, ...ltr })).toBeNull();
    expect(keyAction({ key: 'x', ...ltr })).toBeNull();
  });
});

describe('seekPage / barFraction', () => {
  it('maps a touch on the bar to a page', () => {
    expect(seekPage(0, 14, 14)).toBe(0);
    expect(seekPage(0.5, 14, 14)).toBe(7);
    expect(seekPage(0.999, 14, 14)).toBe(13);
    expect(seekPage(1, 14, 14)).toBe(13);
  });

  it('clamps bad input and keeps previews inside their readable pages', () => {
    expect(seekPage(-1, 14, 14)).toBe(0);
    expect(seekPage(2, 14, 14)).toBe(13);
    expect(seekPage(Number.NaN, 14, 14)).toBe(0);
    expect(seekPage(0.9, 20, 3)).toBe(2);
    expect(seekPage(0.5, 0, 0)).toBe(0);
  });

  it('turns a touch position into a fraction of the bar', () => {
    expect(barFraction(50, 200)).toBe(0.25);
    expect(barFraction(-10, 200)).toBe(0);
    expect(barFraction(400, 200)).toBe(1);
    expect(barFraction(10, 0)).toBe(0);
    expect(barFraction(Number.NaN, 200)).toBe(0);
  });
});

describe('screen-reader labels', () => {
  const rect = { x: 0, y: 0, w: 1, h: 1 };
  const bare = {
    label: '3',
    panels: [
      { id: 'a', rect },
      { id: 'b', rect },
    ],
  };
  const described = {
    label: '4',
    alt: 'A city skyline at night',
    panels: [
      { id: 'a', rect, alt: 'Smoke over the towers.' },
      { id: 'b', rect },
    ],
  };

  it('falls back to the page number when the publisher wrote nothing', () => {
    expect(pageLabel(bare)).toBe('Page 3.');
    expect(panelLabel(bare, 1, false)).toBe('Page 3, panel 2 of 2.');
    expect(panelLabel({ label: 'End', panels: [] }, 0, false)).toBe('Page End.');
  });

  it('uses the page description, punctuated', () => {
    expect(pageLabel(described)).toBe('Page 4. A city skyline at night.');
    expect(panelLabel(described, 0, true)).toBe('Page 4. A city skyline at night.');
  });

  it('builds a page label from panel descriptions when the page has none', () => {
    const panelsOnly = { ...described, alt: undefined };
    expect(pageLabel(panelsOnly)).toBe('Page 4. Panel 1: Smoke over the towers.');
  });

  it('describes the current panel, else the page', () => {
    expect(panelLabel(described, 0, false)).toBe('Page 4, panel 1 of 2. Smoke over the towers.');
    expect(panelLabel(described, 1, false)).toBe('Page 4, panel 2 of 2. A city skyline at night.');
  });

  it('reads a spread page by page', () => {
    expect(spreadLabel([bare, described])).toBe('Page 3. Page 4. A city skyline at night.');
  });
});
