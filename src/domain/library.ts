import { IMPORTED_CAPABILITIES } from './capabilities';
import { PANEL_ALGO_VERSION } from './panels/detect';
import type { Capability, Chapter, NormRect, Page, Position, ReadingDirection } from './types';

/**
 * Personal library: comics the reader imported from their own device. Files
 * stay on the device; nothing here is uploaded anywhere.
 */

export type ImportFormat = 'cbz' | 'pdf' | 'images';

export type LocalPage = {
  id: string;
  file: string;
  width: number;
  height: number;
  /**
   * Panels found by automatic detection, in reading order. `undefined` means
   * not scanned yet; `[]` means scanned and none found (Sigil View then steps
   * through the whole page).
   */
  panels?: NormRect[];
};

export type LocalPublication = {
  id: string;
  title: string;
  author?: string;
  seriesName?: string;
  number?: string;
  format: ImportFormat;
  importedAt: string;
  sizeBytes: number;
  direction: ReadingDirection;
  pages: LocalPage[];
  coverPage: number;
  /** Version of the detection algorithm that produced the pages' panels. */
  panelsV?: number;
};

export type Collection = { id: string; name: string; createdAt: string; itemKeys: string[] };

/** Progress key for an imported comic (series ids never contain ':'). */
export const localKey = (id: string) => `local:${id}`;
export const isLocalKey = (key: string) => key.startsWith('local:');
export const localIdOf = (key: string) => key.slice('local:'.length);

/** Adapt an imported comic to the reader's chapter shape. */
export function chapterFromLocal(pub: LocalPublication, resolve: (file: string) => string): Chapter {
  const current = pub.panelsV === PANEL_ALGO_VERSION;
  const pages: Page[] = pub.pages.map((p, i) => ({
    id: `${pub.id}:${p.id}`,
    src: resolve(p.file),
    label: String(i + 1),
    width: p.width,
    height: p.height,
    panels: (current ? (p.panels ?? []) : []).map((rect, k) => ({ id: `${pub.id}:${p.id}:s${k}`, rect })),
    glyphs: [],
  }));
  return {
    id: localKey(pub.id),
    seriesId: localKey(pub.id),
    number: 1,
    title: pub.title,
    contentStatus: 'complete',
    pages,
    credits: pub.author ? [{ role: 'Author', name: pub.author }] : [],
  };
}

export type Bookmark = { id: string; key: string; chapterId: string; page: number; createdAt: string };
export type HistoryEntry = { key: string; chapterId: string; at: string };

export type ShelfItem = {
  key: string;
  kind: 'series' | 'local';
  title: string;
  addedAt?: string;
  lastReadAt?: string;
  progress: number;
  completed: boolean;
  favorite: boolean;
  purchased: boolean;
};

export type Shelves = {
  continueReading: ShelfItem[];
  recentlyAdded: ShelfItem[];
  favorites: ShelfItem[];
  completed: ShelfItem[];
  unread: ShelfItem[];
  imported: ShelfItem[];
  purchased: ShelfItem[];
  collections: { collection: Collection; items: ShelfItem[] }[];
};

/** Fraction of pages reached for a single-chapter item. */
export function pageProgress(furthest: Position | undefined, pageCount: number): number {
  if (!furthest || furthest.chapter < 0 || pageCount === 0) return 0;
  return Math.min(1, (furthest.page + 1) / pageCount);
}

/** Build every shelf from flat items. Pure, so the library screen is tested. */
export function buildShelves(items: ShelfItem[], collections: Collection[]): Shelves {
  const byRecent = (a: ShelfItem, b: ShelfItem) => (b.lastReadAt ?? '').localeCompare(a.lastReadAt ?? '');
  const byAdded = (a: ShelfItem, b: ShelfItem) => (b.addedAt ?? '').localeCompare(a.addedAt ?? '');
  return {
    continueReading: items.filter((i) => i.lastReadAt && !i.completed && i.progress > 0).sort(byRecent),
    recentlyAdded: items.filter((i) => i.addedAt).sort(byAdded).slice(0, 12),
    favorites: items.filter((i) => i.favorite),
    completed: items.filter((i) => i.completed),
    unread: items.filter((i) => i.progress === 0 && !i.completed),
    imported: items.filter((i) => i.kind === 'local').sort(byAdded),
    purchased: items.filter((i) => i.purchased),
    collections: collections.map((c) => ({ collection: c, items: c.itemKeys.map((k) => items.find((i) => i.key === k)).filter((x): x is ShelfItem => !!x) })),
  };
}

/** "Chapter One · Signal Lost", or just "Prologue" when label and title match. */
export function chapterName(c: { label?: string; title: string }): string {
  return c.label && c.label !== c.title ? `${c.label} · ${c.title}` : c.title;
}

// ── Automatic panels ────────────────────────────────────────────────────────

/** Has this page been scanned by the current algorithm? */
export const isScanned = (pub: LocalPublication, index: number): boolean =>
  pub.panelsV === PANEL_ALGO_VERSION && pub.pages[index]?.panels !== undefined;

export type ScanProgress = { scanned: number; total: number; withPanels: number };

export function scanProgress(pub: LocalPublication): ScanProgress {
  let scanned = 0;
  let withPanels = 0;
  for (let i = 0; i < pub.pages.length; i++) {
    if (!isScanned(pub, i)) continue;
    scanned++;
    if ((pub.pages[i].panels?.length ?? 0) > 0) withPanels++;
  }
  return { scanned, total: pub.pages.length, withPanels };
}

/**
 * Capabilities of an imported comic. Plain reading always; Sigil View joins
 * once automatic detection has found panels (and only if the reader allows it).
 */
export function capabilitiesForLocal(pub: LocalPublication, autoPanels: boolean): Capability[] {
  const caps: Capability[] = [...IMPORTED_CAPABILITIES];
  if (autoPanels && scanProgress(pub).withPanels > 0) caps.push('sigil');
  return caps;
}

/** One line for the reader's settings: what automatic detection is doing for this comic. */
export function scanStatus(p: ScanProgress, enabled: boolean): string {
  if (!enabled) return 'Off. Sigil View needs panels, so it is hidden for imported comics.';
  if (p.total === 0) return '';
  if (p.scanned < p.total) return `Scanning pages… ${p.scanned} of ${p.total}`;
  if (p.withPanels === 0) return 'No clear panels found. This comic reads whole pages.';
  return `Panels found on ${p.withPanels} of ${p.total} pages. Other pages show whole.`;
}
