import { PANEL_ALGO_VERSION } from '@/domain/panels/detect';
import { capabilitiesForLocal, chapterFromLocal, isScanned, scanProgress, scanStatus, type LocalPublication } from '@/domain/library';
import { initialState, migrate, reduce } from '@/state/model';

const r = (x: number) => ({ x, y: 0, w: 0.4, h: 0.4 });

const pub = (over: Partial<LocalPublication> = {}): LocalPublication => ({
  id: 'c1',
  title: 'Saga 01',
  format: 'cbz',
  importedAt: '2026-12-18T00:00:00.000Z',
  sizeBytes: 1,
  direction: 'ltr',
  coverPage: 0,
  pages: [
    { id: 'p0001', file: 'page-0001.jpg', width: 800, height: 1200 },
    { id: 'p0002', file: 'page-0002.jpg', width: 800, height: 1200 },
    { id: 'p0003', file: 'page-0003.jpg', width: 800, height: 1200 },
  ],
  ...over,
});

const withPub = (p = pub()) => reduce(initialState, { type: 'addPublication', publication: p });

describe('setPanels', () => {
  it('stores panels per page and stamps the algorithm version', () => {
    const s = reduce(withPub(), { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0001: [r(0), r(0.5)], p0002: [] } });
    const p = s.library[0];
    expect(p.panelsV).toBe(PANEL_ALGO_VERSION);
    expect(p.pages[0].panels).toHaveLength(2);
    expect(p.pages[1].panels).toEqual([]); // scanned, none found
    expect(p.pages[2].panels).toBeUndefined(); // not scanned yet
    expect([isScanned(p, 0), isScanned(p, 1), isScanned(p, 2)]).toEqual([true, true, false]);
  });

  it('merges later batches without losing earlier results', () => {
    let s = reduce(withPub(), { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0001: [r(0)] } });
    s = reduce(s, { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0003: [r(0.2)] } });
    expect(s.library[0].pages.map((p) => p.panels?.length)).toEqual([1, undefined, 1]);
  });

  it('drops results from an older algorithm and rescans results stored by one', () => {
    const old = withPub(pub({ panelsV: PANEL_ALGO_VERSION - 1, pages: pub().pages.map((p) => ({ ...p, panels: [r(0)] })) }));
    expect(isScanned(old.library[0], 0)).toBe(false); // stale: treated as unscanned
    const stale = reduce(old, { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION - 1, direction: 'ltr', pages: { p0001: [r(0)] } });
    expect(stale).toBe(old); // an old worker's late result is ignored
    const fresh = reduce(old, { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0001: [] } });
    expect(fresh.library[0].pages[0].panels).toEqual([]);
    expect(fresh.library[0].pages[1].panels).toBeUndefined(); // old results were cleared, not kept
  });

  it('ignores an unknown comic', () => {
    const s = withPub();
    expect(reduce(s, { type: 'setPanels', id: 'nope', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: {} })).toBe(s);
  });

  it('rescan clears every page and the version', () => {
    let s = reduce(withPub(), { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0001: [r(0)], p0002: [], p0003: [] } });
    s = reduce(s, { type: 'rescanPanels', id: 'c1' });
    expect(s.library[0].panelsV).toBeUndefined();
    expect(s.library[0].pages.every((p) => p.panels === undefined)).toBe(true);
    expect(scanProgress(s.library[0]).scanned).toBe(0);
  });

  it('autoPanels defaults on, can be switched off, and survives migration of older saves', () => {
    expect(initialState.autoPanels).toBe(true);
    expect(reduce(initialState, { type: 'set', patch: { autoPanels: false } }).autoPanels).toBe(false);
    const { autoPanels: _a, ...legacy } = initialState; // a v2 save from before this setting existed
    expect(migrate(legacy).autoPanels).toBe(true);
  });

  it('keeps panels when other details are edited, and removes them with the comic', () => {
    let s = reduce(withPub(), { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0001: [r(0)] } });
    s = reduce(s, { type: 'updatePublication', id: 'c1', patch: { title: 'Renamed', direction: 'ltr', coverPage: 1 } });
    expect(s.library[0].pages[0].panels).toHaveLength(1);
    expect(reduce(s, { type: 'removePublication', id: 'c1' }).library).toEqual([]);
  });

  it('invalidates found panels when the reading direction changes (panel order follows it)', () => {
    let s = reduce(withPub(), { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0001: [r(0), r(0.5)], p0002: [] } });
    expect(isScanned(s.library[0], 0)).toBe(true);
    s = reduce(s, { type: 'updatePublication', id: 'c1', patch: { direction: 'rtl' } });
    expect(s.library[0].direction).toBe('rtl');
    expect(s.library[0].panelsV).toBeUndefined();
    expect(s.library[0].pages.every((p) => p.panels === undefined)).toBe(true);
    expect(isScanned(s.library[0], 0)).toBe(false); // so the next open rescans in the new order
    expect(chapterFromLocal(s.library[0], (f) => f).pages[0].panels).toEqual([]);
  });

  it('ignores results found under the old direction (a scan still running when it changed)', () => {
    let s = reduce(withPub(), { type: 'updatePublication', id: 'c1', patch: { direction: 'rtl' } });
    const late = reduce(s, { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages: { p0001: [r(0), r(0.5)] } });
    expect(late).toBe(s);
    s = reduce(s, { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'rtl', pages: { p0001: [r(0.5), r(0)] } });
    expect(s.library[0].pages[0].panels).toEqual([r(0.5), r(0)]);
  });
});

describe('imported comics in the reader', () => {
  const scanned = (pages: Record<string, ReturnType<typeof r>[]>) =>
    reduce(withPub(), { type: 'setPanels', id: 'c1', version: PANEL_ALGO_VERSION, direction: 'ltr', pages }).library[0];

  it('maps detected panels onto reader pages with stable unique ids', () => {
    const ch = chapterFromLocal(scanned({ p0001: [r(0), r(0.5)], p0002: [] }), (f) => `file:///${f}`);
    expect(ch.pages[0].panels.map((p) => p.id)).toEqual(['c1:p0001:s0', 'c1:p0001:s1']);
    expect(ch.pages[0].panels[1].rect).toEqual(r(0.5));
    expect(ch.pages[1].panels).toEqual([]);
    expect(ch.pages[2].panels).toEqual([]);
    expect(new Set(ch.pages.flatMap((p) => p.panels.map((x) => x.id))).size).toBe(2);
  });

  it('shows no panels from a stale algorithm', () => {
    const stale = pub({ panelsV: 0, pages: pub().pages.map((p) => ({ ...p, panels: [r(0)] })) });
    expect(chapterFromLocal(stale, (f) => f).pages.every((p) => p.panels.length === 0)).toBe(true);
  });

  it('adds Sigil View only once panels are found, and only if enabled', () => {
    expect(capabilitiesForLocal(pub(), true)).toEqual(['standard']);
    expect(capabilitiesForLocal(scanned({ p0001: [] }), true)).toEqual(['standard']); // scanned, none found
    expect(capabilitiesForLocal(scanned({ p0001: [r(0)] }), true)).toEqual(['standard', 'sigil']);
    expect(capabilitiesForLocal(scanned({ p0001: [r(0)] }), false)).toEqual(['standard']);
  });

  it('describes scan progress in one plain line', () => {
    const none = { scanned: 0, total: 0, withPanels: 0 };
    expect(scanStatus({ scanned: 2, total: 9, withPanels: 1 }, true)).toBe('Scanning pages… 2 of 9');
    expect(scanStatus({ scanned: 9, total: 9, withPanels: 0 }, true)).toMatch(/No clear panels/);
    expect(scanStatus({ scanned: 9, total: 9, withPanels: 6 }, true)).toBe('Panels found on 6 of 9 pages. Other pages show whole.');
    expect(scanStatus({ scanned: 9, total: 9, withPanels: 6 }, false)).toMatch(/^Off/);
    expect(scanStatus(none, true)).toBe('');
  });
});
