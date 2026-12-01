import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  View,
  type GestureResponderEvent,
  type HostInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';

import { contentPoint, createTapClassifier, DOUBLE_TAP_ZOOM, MAX_ZOOM, unzoomRect, zoomRectAround, ZOOMED_EPSILON } from '@/domain/zoom';

import type { ZoomSurfaceProps } from './zoom-surface.types';

/**
 * iOS: the system's own pinch-zoom (UIScrollView, as in Photos). Pinch, pan
 * while zoomed and rubber-banding are all native. Double-tap zooms into the
 * tapped point or back out. Content larger than the viewport (fit width /
 * height) scrolls and still zooms.
 */
export function ZoomSurface({
  width,
  height,
  contentWidth,
  contentHeight,
  children,
  onTap,
  doubleTapZoom = false,
  onZoomChange,
  resetKey,
  enabled = true,
}: ZoomSurfaceProps) {
  const scroll = useRef<ScrollViewInstance>(null);
  const frame = useRef<HostInstance>(null);
  const origin = useRef({ x: 0, y: 0 });
  const metrics = useRef({ z: 1, x: 0, y: 0 });
  const [zoomed, setZoomed] = useState(false);
  const view = useMemo(() => ({ width, height }), [width, height]);
  const content = useMemo(() => ({ width: contentWidth, height: contentHeight }), [contentWidth, contentHeight]);

  const zoomTo = (rect: { x: number; y: number; width: number; height: number }, animated = true) =>
    scroll.current?.scrollResponderZoomTo({ ...rect, animated });

  // Leaving a panel (Sigil) or changing pages resets the zoom.
  useEffect(() => {
    if (metrics.current.z > ZOOMED_EPSILON) zoomTo(unzoomRect({ x: 0, y: 0 }, view, content), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  // Latest props for the tap classifier, which outlives renders.
  const latest = useRef({ onTap, view, content });
  useEffect(() => {
    latest.current = { onTap, view, content };
  });
  const taps = useRef<ReturnType<typeof createTapClassifier> | null>(null);
  useEffect(() => () => taps.current?.cancel(), []);

  const doubleTapAt = (touch: { x: number; y: number }) => {
    const { z, x, y } = metrics.current;
    const { view: v, content: c } = latest.current;
    const p = contentPoint(touch, { x, y }, z, v, c);
    // Zoom out to exactly 1x, keeping the tapped spot in view on tall pages.
    if (z > ZOOMED_EPSILON) return zoomTo(unzoomRect(p, v, c));
    zoomTo(zoomRectAround(p, DOUBLE_TAP_ZOOM, v, c));
  };

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { zoomScale, contentOffset } = e.nativeEvent;
    metrics.current = {
      z: zoomScale ?? 1,
      x: contentOffset.x,
      y: contentOffset.y,
    };
    const z = (zoomScale ?? 1) > ZOOMED_EPSILON;
    if (z !== zoomed) {
      setZoomed(z);
      onZoomChange?.(z);
    }
  };

  const onPress = (e: GestureResponderEvent) => {
    const touch = {
      x: e.nativeEvent.pageX - origin.current.x,
      y: e.nativeEvent.pageY - origin.current.y,
    };
    if (doubleTapZoom) {
      taps.current ??= createTapClassifier(() => latest.current.onTap?.(), doubleTapAt);
      taps.current.tap(touch, Date.now());
    } else onTap?.();
  };

  return (
    <View ref={frame} style={{ width, height }} onLayout={() => frame.current?.measureInWindow((x, y) => (origin.current = { x, y }))}>
      <ScrollView
        ref={scroll}
        style={{ width, height }}
        contentContainerStyle={{ width: contentWidth, height: contentHeight }}
        minimumZoomScale={1}
        maximumZoomScale={enabled ? MAX_ZOOM : 1}
        pinchGestureEnabled={enabled}
        bouncesZoom
        centerContent
        scrollEventThrottle={16}
        onScroll={onScroll}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        // Content no larger than the viewport must not swallow swipes meant for the pager.
        alwaysBounceHorizontal={false}
        alwaysBounceVertical={false}
        directionalLockEnabled={!zoomed}
        accessibilityHint={enabled ? (zoomed ? 'Zoomed in. Double-tap to zoom out.' : 'Pinch to zoom.') : undefined}
      >
        {onTap || doubleTapZoom ? (
          <Pressable onPress={onPress} style={{ width: contentWidth, height: contentHeight }}>
            {children}
          </Pressable>
        ) : (
          children
        )}
      </ScrollView>
    </View>
  );
}
