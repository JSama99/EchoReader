import { useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Haptics from 'expo-haptics';
import { FlatList, Platform, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { spreadLabel } from '@/domain/a11y';
import { spreadsFor, type Step } from '@/domain/sigil';
import type { Chapter, GlyphHotspot, Position, ReadingDirection } from '@/domain/types';
import { fitPage, type FitMode } from '@/domain/fit';

import type { ReaderNavRef } from './nav';
import { PageArt } from './page-art';
import { ZoomSurface } from './zoom-surface';

const GAP = 4;
/** The list item after the last page that holds the chapter-end card. */
const END = 'end' as const;
type Item = number[] | typeof END;

/**
 * Whole pages, swiped. Fit page / width / height, pinch and double-tap zoom.
 * On wide landscape screens in fit-page mode, pages pair into spreads.
 * Right-to-left books invert the list and the pair order, like a printed manga.
 * With an `end` card, one more page follows the last: swipe on to finish.
 */
export function PagesReader({
  chapter,
  pageCount,
  initialPage,
  direction,
  fit,
  background,
  furthest,
  echoEnabled,
  showPins,
  reduceMotion,
  onStep,
  onGlyph,
  onTap,
  nav,
  end,
}: {
  chapter: Chapter;
  /** Readable pages (fewer than chapter.pages for previews). */
  pageCount: number;
  initialPage: number;
  direction: ReadingDirection;
  fit: FitMode;
  background: string;
  furthest: Position;
  echoEnabled: boolean;
  showPins: boolean;
  reduceMotion: boolean;
  onStep: (s: Step) => void;
  onGlyph: (g: GlyphHotspot) => void;
  onTap: () => void;
  /** Keyboard and scrubber navigation. */
  nav?: ReaderNavRef;
  /** Shown as a final page (the chapter-end card). */
  end?: ReactNode;
}) {
  const [vp, setVp] = useState({ width: 0, height: 0 });
  const [zoomed, setZoomed] = useState(false);
  const last = useRef(-1);
  const list = useRef<FlatList<Item>>(null);
  // The list index on screen (may be the end card, which `last` never is).
  const at = useRef(-1);
  const pages = chapter.pages.slice(0, pageCount);
  const spread = fit === 'page' && vp.width > vp.height && vp.width >= 900;
  const groups = useMemo(() => spreadsFor(pages.length, spread), [pages.length, spread]);
  const data = useMemo<Item[]>(() => (end ? [...groups, END] : groups), [groups, end]);
  const initialIndex = Math.max(
    0,
    groups.findIndex((g) => g.includes(initialPage)),
  );

  const show = (index: number) => list.current?.scrollToIndex({ index, animated: !reduceMotion });
  useImperativeHandle(
    nav,
    () => ({
      turn(dir) {
        const from = at.current < 0 ? initialIndex : at.current;
        const to = from + dir;
        if (zoomed || to < 0 || to >= data.length) return false;
        show(to);
        return true;
      },
      goTo(page) {
        const i = groups.findIndex((g) => g.includes(page));
        if (i >= 0 && !zoomed) show(i);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.length, groups, initialIndex, zoomed, reduceMotion],
  );

  const report = (groupIndex: number) => {
    at.current = groupIndex;
    if (groupIndex === last.current || !groups[groupIndex]) return;
    // A soft tick on each page turn (not on first open), like a physical page.
    if (last.current !== -1 && Platform.OS !== 'web' && !reduceMotion) void Haptics.selectionAsync();
    last.current = groupIndex;
    // Seeing a whole page (or spread) counts as reaching its last panel.
    const page = groups[groupIndex][groups[groupIndex].length - 1];
    onStep({ page, panel: Math.max(0, pages[page].panels.length - 1) });
  };

  // Scroll events from a hidden list (offset reset to 0) are not reading.
  const hidden = (e: NativeSyntheticEvent<NativeScrollEvent>) => e.nativeEvent.layoutMeasurement.width === 0;
  const onEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (hidden(e)) return;
    const i = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, vp.width));
    report(Math.min(data.length - 1, Math.max(0, i)));
  };
  // Wheel, trackpad and keyboard scrolling on web never fire momentum events,
  // so also report whenever the list comes to rest exactly on a page.
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (hidden(e)) return;
    const x = e.nativeEvent.contentOffset.x;
    const i = Math.round(x / Math.max(1, vp.width));
    if (Math.abs(x - i * vp.width) < 1) report(Math.min(data.length - 1, Math.max(0, i)));
  };

  return (
    <View
      style={{ flex: 1, backgroundColor: background }}
      // A hidden reader (behind a full-screen modal on web) lays out at 0×0;
      // keep the last real size so the list is not torn down and rebuilt.
      onLayout={(e) => e.nativeEvent.layout.width > 0 && setVp(e.nativeEvent.layout)}
    >
      {vp.width > 0 && (
        <FlatList
          ref={list}
          key={`${spread ? 'spread' : 'single'}-${fit}`}
          data={data}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomed}
          inverted={direction === 'rtl'}
          initialScrollIndex={initialIndex}
          getItemLayout={(_, index) => ({
            length: vp.width,
            offset: vp.width * index,
            index,
          })}
          onMomentumScrollEnd={onEnd}
          onScroll={onScroll}
          scrollEventThrottle={32}
          onScrollToIndexFailed={() => {}}
          onLayout={() => report(initialIndex)}
          showsHorizontalScrollIndicator={false}
          keyExtractor={(g) => (g === END ? END : g.join('-'))}
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          renderItem={({ item }) => {
            if (item === END) {
              return <View style={{ width: vp.width, height: vp.height, justifyContent: 'center', padding: 20 }}>{end}</View>;
            }
            const group = (direction === 'rtl' ? [...item].reverse() : item).map((i) => ({ i, p: pages[i] }));
            const pad = fit === 'page' ? 16 : 0;
            let sizes = group.map(({ p }) => fitPage(p, vp, fit, pad));
            if (group.length > 1) {
              // Spreads share a height so the pages sit flush.
              const ratioSum = group.reduce((a, { p }) => a + p.width / p.height, 0);
              const h = Math.min(vp.height - pad * 2, (vp.width - pad * 2 - GAP * (group.length - 1)) / ratioSum);
              sizes = group.map(({ p }) => ({
                width: (h * p.width) / p.height,
                height: h,
              }));
            }
            const contentW = sizes.reduce((a, s) => a + s.width, 0) + GAP * (sizes.length - 1);
            const contentH = Math.max(...sizes.map((s) => s.height));
            const art = (
              <View style={{ flexDirection: 'row', gap: GAP }} accessibilityLabel={spreadLabel(group.map(({ p }) => p))}>
                {group.map(({ i, p }, k) => (
                  <PageArt
                    key={p.id}
                    page={p}
                    pageIndex={i}
                    chapterNumber={chapter.number}
                    width={sizes[k].width}
                    height={sizes[k].height}
                    furthest={furthest}
                    echoEnabled={echoEnabled}
                    showPins={showPins}
                    onGlyph={onGlyph}
                  />
                ))}
              </View>
            );
            return (
              <ZoomSurface
                width={vp.width}
                height={vp.height}
                contentWidth={contentW}
                contentHeight={contentH}
                onTap={onTap}
                doubleTapZoom
                onZoomChange={setZoomed}
                reduceMotion={reduceMotion}
              >
                {art}
              </ZoomSurface>
            );
          }}
        />
      )}
    </View>
  );
}
