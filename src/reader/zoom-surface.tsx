import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Zoomable } from './zoomable';
import type { ZoomSurfaceProps } from './zoom-surface.types';

/**
 * Android and web: gesture-handler pinch / pan / double-tap (see Zoomable).
 * Content larger than the viewport scrolls natively. iOS uses
 * zoom-surface.ios.tsx (the system's UIScrollView zoom).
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
  reduceMotion,
}: ZoomSurfaceProps) {
  const [zoomed, setZoomed] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [seenKey, setSeenKey] = useState(resetKey);
  // A new resetKey while zoomed remounts the zoom layer at 1×. Done during
  // render (derived state), so an unzoomed surface never remounts its content.
  if (resetKey !== seenKey) {
    setSeenKey(resetKey);
    if (zoomed) {
      setZoomed(false);
      setEpoch((e) => e + 1);
    }
  }
  const report = (z: boolean) => {
    setZoomed(z);
    onZoomChange?.(z);
  };
  const body = onTap ? (
    <Pressable onPress={onTap} style={{ width: contentWidth, height: contentHeight }}>
      {children}
    </Pressable>
  ) : (
    children
  );
  if (contentWidth > width + 1 || contentHeight > height + 1) {
    const vertical = contentHeight > height + 1;
    return (
      <ScrollView
        horizontal={!vertical}
        style={{ width, height }}
        contentContainerStyle={{
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: width,
          minHeight: height,
        }}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
      >
        {body}
      </ScrollView>
    );
  }
  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      {enabled ? (
        <Zoomable
          key={epoch}
          width={contentWidth}
          height={contentHeight}
          doubleTap={doubleTapZoom}
          onZoomChange={report}
          reduceMotion={reduceMotion}
        >
          {body}
        </Zoomable>
      ) : (
        body
      )}
    </View>
  );
}
