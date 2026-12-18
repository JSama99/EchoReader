import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type GestureResponderEvent, type HostInstance } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { panelLabel } from '@/domain/a11y';
import { activeGlyphs } from '@/domain/spoilers';
import {
  cameraForRect,
  FULL_PAGE,
  hitRect,
  NO_INSETS,
  originCompensation,
  screenToPage,
  sigilStep,
  swipeAction,
  tapZoneAction,
  type Insets,
  type Step,
} from '@/domain/sigil';
import type { Chapter, GlyphHotspot, Position, ReadingDirection } from '@/domain/types';
import { color } from '@/theme/tokens';

import { PageArt } from './page-art';
import { ZoomSurface } from './zoom-surface';

/**
 * Sigil View: an authored camera moves panel to panel. Tap the advancing edge
 * to go forward, the other edge to go back, the center for the menu. Taps on
 * an Echo glyph are resolved by inverting the camera, so glyphs never fight
 * the tap zones. Pinch to zoom into a panel's lettering; moving to another
 * panel returns to the authored framing. Tap zones follow the screen, not the
 * zoomed content, so the edges keep working while zoomed.
 *
 * - Swipe horizontally to turn, like a page (not while zoomed: then you pan).
 * - Panels are framed inside the safe area, clear of the notch and home bar.
 * - Neighbouring pages stay mounted (invisible), so crossing onto a new page
 *   never flashes black while its art loads. Crossing a page cuts the camera
 *   and fades the new page in; within a page the camera glides.
 * - In full-page mode each step is a whole page.
 */
export function SigilReader({
  chapter,
  pageCount,
  reduceMotion,
  step,
  direction,
  transition,
  furthest,
  echoEnabled,
  fullPage,
  onStep,
  onGlyph,
  onMenu,
  onEnd,
  onInteract,
  insets = NO_INSETS,
}: {
  chapter: Chapter;
  /** Readable pages (fewer than chapter.pages for previews). */
  pageCount: number;
  /** Cut between panels and skip camera animation. */
  reduceMotion: boolean;
  step: Step;
  direction: ReadingDirection;
  transition: 'glide' | 'cut';
  furthest: Position;
  echoEnabled: boolean;
  fullPage: boolean;
  onStep: (s: Step) => void;
  onGlyph: (g: GlyphHotspot) => void;
  onMenu: () => void;
  onEnd: () => void;
  /** The reader navigated by tapping or swiping the art (used to tuck the chrome away). */
  onInteract?: () => void;
  /** Screen edges to keep panels clear of (safe area). */
  insets?: Insets;
}) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [zoomed, setZoomed] = useState(false);
  const root = useRef<HostInstance>(null);
  const rootX = useRef(0);
  const pages = useMemo(() => chapter.pages.slice(0, pageCount), [chapter.pages, pageCount]);
  const page = pages[step.page];

  // Draw the page at a base size that fits the viewport; the camera zooms from there.
  const pageSize = useMemo(() => {
    if (!page || viewport.width === 0) return { width: 0, height: 0 };
    const s = Math.min(viewport.width / page.width, viewport.height / page.height);
    return { width: page.width * s, height: page.height * s };
  }, [page, viewport]);

  const rect = fullPage ? FULL_PAGE : (page?.panels[step.panel]?.rect ?? FULL_PAGE);
  const { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft } = insets;
  const camera = useMemo(
    () => cameraForRect(rect, pageSize, viewport, 12, 4, { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft }),
    [rect, pageSize, viewport, insetTop, insetRight, insetBottom, insetLeft],
  );
  // Pages kept mounted around the current one so their art is already decoded.
  const nearby = useMemo(() => [step.page - 1, step.page, step.page + 1].filter((i) => pages[i]), [pages, step.page]);
  const shownPage = useRef(step.page);
  const pressStart = useRef<{ x: number; y: number } | null>(null);

  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const sc = useSharedValue(1);
  // Spotlight: the active panel's rectangle in viewport coordinates.
  const sx = useSharedValue(0);
  const sy = useSharedValue(0);
  const sw = useSharedValue(0);
  const sh = useSharedValue(0);
  const fade = useSharedValue(1);

  useEffect(() => {
    if (pageSize.width === 0) return;
    const glide = transition === 'glide' && !reduceMotion;
    // Gliding from a panel on the old page onto the new page's art would show
    // the new page in the old framing; cut instead, and fade the page in.
    const crossed = shownPage.current !== step.page;
    shownPage.current = step.page;
    const cfg = {
      duration: glide && !crossed ? 420 : 0,
      easing: Easing.bezier(0.2, 0.8, 0.2, 1),
    };
    if (crossed && glide) {
      fade.value = 0;
      fade.value = withTiming(1, { duration: 220, easing: Easing.out(Easing.quad) });
    }
    // Transforms scale around the view's center on every platform; convert the
    // camera's top-left-origin translation so we never depend on transformOrigin.
    const o = originCompensation(camera, pageSize);
    tx.value = withTiming(o.x, cfg);
    ty.value = withTiming(o.y, cfg);
    sc.value = withTiming(camera.scale, cfg);
    sx.value = withTiming(camera.translateX + rect.x * pageSize.width * camera.scale, cfg);
    sy.value = withTiming(camera.translateY + rect.y * pageSize.height * camera.scale, cfg);
    sw.value = withTiming(rect.w * pageSize.width * camera.scale, cfg);
    sh.value = withTiming(rect.h * pageSize.height * camera.scale, cfg);
  }, [camera, pageSize, rect, transition, reduceMotion, step.page, tx, ty, sc, sx, sy, sw, sh, fade]);

  const animated = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: sc.value }],
  }));
  const maskTop = useAnimatedStyle(() => ({ height: Math.max(0, sy.value) }));
  const maskBottom = useAnimatedStyle(() => ({ top: sy.value + sh.value }));
  const maskLeft = useAnimatedStyle(() => ({
    top: sy.value,
    height: sh.value,
    width: Math.max(0, sx.value),
  }));
  const maskRight = useAnimatedStyle(() => ({
    top: sy.value,
    height: sh.value,
    left: sx.value + sw.value,
  }));

  const go = (dir: 1 | -1) => {
    const target = sigilStep(pages, step, dir, fullPage);
    if (target) {
      // A light tick when the camera crosses onto a new page.
      if (target.page !== step.page && Platform.OS !== 'web' && !reduceMotion) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      onStep(target);
    } else if (dir === 1) onEnd();
  };

  const onPress = (e: GestureResponderEvent) => {
    // locationX is undefined on web; the reader fills the screen, so page coords work.
    const ne = e.nativeEvent;
    // A horizontal drag turns the page. While zoomed a drag pans instead.
    const start = pressStart.current;
    pressStart.current = null;
    if (start && !zoomed) {
      const swipe = swipeAction(ne.pageX - start.x, ne.pageY - start.y, direction);
      if (swipe) {
        onInteract?.();
        return go(swipe === 'next' ? 1 : -1);
      }
    }
    // x/y: the tap in unzoomed stage coordinates (for glyph hit testing).
    const x = Number.isFinite(ne.locationX) ? ne.locationX : ne.pageX;
    const y = Number.isFinite(ne.locationY) ? ne.locationY : ne.pageY;
    // Zones use where the finger is on screen, even while zoomed in.
    const zoneX = zoomed ? ne.pageX - rootX.current : x;

    if (echoEnabled && page) {
      const p = screenToPage({ x, y }, camera, pageSize);
      const glyph = hitRect(activeGlyphs(page.glyphs, chapter.number, step.page, furthest), p);
      if (glyph) return onGlyph(glyph);
    }

    const action = tapZoneAction(zoneX, viewport.width, direction);
    if (action === 'menu') return onMenu();
    onInteract?.();
    go(action === 'next' ? 1 : -1);
  };

  return (
    <View
      ref={root}
      style={styles.root}
      onLayout={(e) => {
        // Ignore the 0×0 layout of a reader hidden behind a full-screen modal (web).
        if (e.nativeEvent.layout.width === 0) return;
        setViewport(e.nativeEvent.layout);
        root.current?.measureInWindow((x) => (rootX.current = x));
      }}
    >
      {viewport.width > 0 && (
        <ZoomSurface
          width={viewport.width}
          height={viewport.height}
          contentWidth={viewport.width}
          contentHeight={viewport.height}
          resetKey={`${step.page}:${step.panel}:${fullPage}`}
          enabled={Platform.OS !== 'web'}
          onZoomChange={setZoomed}
          reduceMotion={reduceMotion}
        >
          <View
            style={{
              width: viewport.width,
              height: viewport.height,
              overflow: 'hidden',
            }}
          >
            {page && pageSize.width > 0 && (
              <Animated.View style={[styles.stage, { width: pageSize.width, height: pageSize.height }, animated]}>
                {nearby.map((i) => {
                  const p = pages[i];
                  const current = i === step.page;
                  // Neighbours are drawn at their own fitted size, invisible, so their art is decoded and ready.
                  const s = Math.min(viewport.width / p.width, viewport.height / p.height);
                  return (
                    <View
                      key={p.id}
                      style={current ? styles.current : [styles.hidden, { width: p.width * s, height: p.height * s }]}
                      pointerEvents="none"
                      importantForAccessibility={current ? 'auto' : 'no-hide-descendants'}
                      accessibilityElementsHidden={!current}
                    >
                      <PageArt
                        page={p}
                        pageIndex={i}
                        chapterNumber={chapter.number}
                        width={current ? pageSize.width : p.width * s}
                        height={current ? pageSize.height : p.height * s}
                        furthest={furthest}
                        echoEnabled={echoEnabled && current}
                        showPins={false}
                        interactiveGlyphs={false}
                        onGlyph={onGlyph}
                      />
                    </View>
                  );
                })}
              </Animated.View>
            )}
            {!fullPage && pageSize.width > 0 && (
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Animated.View style={[styles.mask, { left: 0, right: 0, top: 0 }, maskTop]} />
                <Animated.View style={[styles.mask, { left: 0, right: 0, bottom: 0 }, maskBottom]} />
                <Animated.View style={[styles.mask, { left: 0 }, maskLeft]} />
                <Animated.View style={[styles.mask, { right: 0 }, maskRight]} />
              </View>
            )}
            <Pressable
              style={StyleSheet.absoluteFill}
              onPressIn={(e) => (pressStart.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })}
              onPress={onPress}
              accessibilityRole="adjustable"
              accessibilityLabel={page ? panelLabel(page, step.panel, fullPage) : 'Reader'}
              accessibilityHint={
                direction === 'rtl'
                  ? 'Swipe up or down to change panel. Tap the left edge for the next panel, the right edge for the previous one, the center for the menu.'
                  : 'Swipe up or down to change panel. Tap the right edge for the next panel, the left edge for the previous one, the center for the menu.'
              }
              accessibilityActions={[
                { name: 'increment', label: fullPage ? 'Next page' : 'Next panel' },
                { name: 'decrement', label: fullPage ? 'Previous page' : 'Previous panel' },
              ]}
              onAccessibilityAction={(ev) => go(ev.nativeEvent.actionName === 'increment' ? 1 : -1)}
            />
          </View>
        </ZoomSurface>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: color.black, overflow: 'hidden' },
  stage: { position: 'absolute', left: 0, top: 0 },
  current: { position: 'absolute', left: 0, top: 0 },
  hidden: { position: 'absolute', left: 0, top: 0, opacity: 0 },
  mask: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.88)' },
});
