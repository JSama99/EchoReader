import { useMemo, useRef, useState } from 'react';
import {
  ScrollView,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';

import { fitPageWidth, panelAtLine, type Step } from '@/domain/sigil';
import { MAX_ZOOM } from '@/domain/zoom';
import type { Chapter, GlyphHotspot, Position } from '@/domain/types';

import { PageArt } from './page-art';

const GUTTER = 10;

/**
 * Vertical strip. Progress = the panel crossing the middle of the screen.
 *
 * The saved position is restored once, when the pages are first laid out.
 * After that the reader owns the scroll position completely: progress updates
 * never move it (v0.2 re-applied it on every update, which pinned readers to
 * their furthest panel and blocked scrolling back to the top).
 * On iOS the whole strip also pinch-zooms natively.
 */
export function ScrollReader({
  chapter,
  pageCount,
  initial,
  background,
  furthest,
  echoEnabled,
  showPins,
  onStep,
  onGlyph,
  onTap,
}: {
  chapter: Chapter;
  /** Readable pages (fewer than chapter.pages for previews). */
  pageCount: number;
  initial: Step;
  background: string;
  showPins: boolean;
  furthest: Position;
  echoEnabled: boolean;
  onStep: (s: Step) => void;
  onGlyph: (g: GlyphHotspot) => void;
  onTap: () => void;
}) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const last = useRef<string>('');
  const dragged = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const restored = useRef(false);
  const [start] = useState(initial);
  const pages = useMemo(() => chapter.pages.slice(0, pageCount), [chapter.pages, pageCount]);

  const layout = useMemo(() => {
    const sizes = pages.map((p) => fitPageWidth(p, viewport.width));
    return sizes.map((size, i) => ({
      top: sizes.slice(0, i).reduce((sum, s) => sum + s.height + GUTTER, 0),
      ...size,
    }));
  }, [pages, viewport.width]);

  const startY = layout[start.page]
    ? Math.max(0, layout[start.page].top + (pages[start.page].panels[start.panel]?.rect.y ?? 0) * layout[start.page].height - 120)
    : 0;

  const restore = () => {
    if (restored.current || viewport.width === 0) return;
    restored.current = true;
    if (startY > 0) scroll.current?.scrollTo({ y: startY, animated: false });
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!restored.current) return;
    const { contentOffset, layoutMeasurement, contentSize, zoomScale = 1 } = e.nativeEvent;
    const atEnd = contentOffset.y + layoutMeasurement.height >= contentSize.height - 24;
    // Layout is in unzoomed points; scroll metrics are zoomed.
    const line = (contentOffset.y + layoutMeasurement.height * 0.5) / (zoomScale || 1);
    let page = 0;
    layout.forEach((l, i) => {
      if (l.top <= line) page = i;
    });
    if (!layout[page]) return;
    let panel = panelAtLine(pages[page], line - layout[page].top, layout[page].height);
    if (atEnd) {
      page = pages.length - 1;
      panel = Math.max(0, pages[page].panels.length - 1);
    }
    const key = `${page}:${panel}`;
    if (key !== last.current) {
      last.current = key;
      onStep({ page, panel });
    }
  };

  return (
    <ScrollView
      ref={scroll}
      style={{ flex: 1, backgroundColor: background }}
      onLayout={(e: LayoutChangeEvent) => setViewport(e.nativeEvent.layout)}
      onScroll={onScroll}
      scrollEventThrottle={64}
      onContentSizeChange={restore}
      contentContainerStyle={{ gap: GUTTER, paddingBottom: 120 }}
      minimumZoomScale={1}
      maximumZoomScale={MAX_ZOOM}
      bouncesZoom
      onTouchStart={(e) => {
        // Two fingers = a pinch, never a tap.
        dragged.current = e.nativeEvent.touches.length > 1;
      }}
      onScrollBeginDrag={() => {
        dragged.current = true;
      }}
      onTouchEnd={() => {
        // A tap (not a drag) on the art toggles the chrome.
        if (!dragged.current) onTap();
      }}
      accessibilityLabel={`${chapter.title}, scroll mode`}
    >
      {viewport.width > 0 &&
        pages.map((p, i) => (
          <PageArt
            key={p.id}
            page={p}
            pageIndex={i}
            chapterNumber={chapter.number}
            width={layout[i].width}
            height={layout[i].height}
            furthest={furthest}
            echoEnabled={echoEnabled}
            showPins={showPins}
            onGlyph={onGlyph}
          />
        ))}
    </ScrollView>
  );
}
