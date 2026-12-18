import type { Page } from './types';

/**
 * Screen-reader labels for comic art. Descriptions come only from the
 * publisher's manifest (`alt` on a page or panel); nothing is invented. With no
 * descriptions the label is just the page number, as before.
 */

const sentence = (s: string) => {
  const t = s.trim();
  return /[.!?…]$/.test(t) ? t : `${t}.`;
};

/** Label for a whole page: its own description, else its panels' in order. */
export function pageLabel(page: Pick<Page, 'label' | 'alt' | 'panels'>): string {
  const head = `Page ${page.label}.`;
  if (page.alt?.trim()) return `${head} ${sentence(page.alt)}`;
  const panels = page.panels
    .map((p, i) => (p.alt?.trim() ? `Panel ${i + 1}: ${sentence(p.alt)}` : null))
    .filter((x): x is string => x !== null);
  return panels.length ? `${head} ${panels.join(' ')}` : head;
}

/** Label for one panel in Sigil View; falls back to the page description. */
export function panelLabel(page: Pick<Page, 'label' | 'alt' | 'panels'>, panel: number, fullPage: boolean): string {
  if (fullPage) return pageLabel(page);
  const count = page.panels.length;
  const head = count > 0 ? `Page ${page.label}, panel ${Math.min(panel, count - 1) + 1} of ${count}.` : `Page ${page.label}.`;
  const alt = page.panels[panel]?.alt?.trim() || page.alt?.trim();
  return alt ? `${head} ${sentence(alt)}` : head;
}

/** Label for a spread of pages shown together. */
export function spreadLabel(pages: Pick<Page, 'label' | 'alt' | 'panels'>[]): string {
  return pages.map(pageLabel).join(' ');
}
