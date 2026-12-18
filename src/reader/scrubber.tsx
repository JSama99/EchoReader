import { useRef, useState } from 'react';
import { View, type GestureResponderEvent, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';

import { barFraction, seekPage } from '@/domain/reader-nav';
import { color, radius } from '@/theme/tokens';
import { T } from '@/ui/kit';

/**
 * The reader's progress bar, made seekable: tap anywhere on it, or drag along
 * it, to jump to that page. While dragging, a bubble shows the page you will
 * land on. Screen readers get an adjustable control (swipe up/down = page).
 */
export function Scrubber({
  value,
  totalPages,
  readablePages,
  page,
  pageLabel,
  onSeek,
  style,
}: {
  /** Progress through the chapter, 0..1. */
  value: number;
  totalPages: number;
  /** A preview can only seek within its readable pages. */
  readablePages: number;
  /** Current page (0-based). */
  page: number;
  pageLabel: (page: number) => string;
  onSeek: (page: number) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const bar = useRef<HostInstance>(null);
  const frame = useRef({ x: 0, width: 0 });
  const [drag, setDrag] = useState<{ page: number; fraction: number } | null>(null);

  const measure = () => bar.current?.measureInWindow((x, _y, width) => (frame.current = { x, width }));
  const at = (e: GestureResponderEvent) => {
    const f = barFraction(e.nativeEvent.pageX - frame.current.x, frame.current.width);
    return { fraction: f, page: seekPage(f, totalPages, readablePages) };
  };

  const shown = drag ? drag.fraction : Math.min(1, Math.max(0, value));
  const last = Math.max(0, readablePages - 1);

  return (
    <View
      ref={bar}
      onLayout={measure}
      style={[{ height: 32, justifyContent: 'center' }, style]}
      hitSlop={{ top: 8, bottom: 8 }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      // Keep the drag even if the finger strays vertically off the bar.
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        measure();
        setDrag(at(e));
      }}
      onResponderMove={(e) => setDrag(at(e))}
      onResponderRelease={(e) => {
        const target = at(e).page;
        setDrag(null);
        if (target !== page) onSeek(target);
      }}
      onResponderTerminate={() => setDrag(null)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Page"
      accessibilityValue={{ min: 1, max: readablePages, now: page + 1, text: `Page ${pageLabel(page)} of ${totalPages}` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const target = e.nativeEvent.actionName === 'increment' ? Math.min(last, page + 1) : Math.max(0, page - 1);
        if (target !== page) onSeek(target);
      }}
    >
      <View style={{ height: drag ? 6 : 4, borderRadius: radius.full, backgroundColor: color.ash, overflow: 'hidden' }}>
        <View
          style={{ width: `${Math.round(shown * 1000) / 10}%`, height: '100%', backgroundColor: color.ember, borderRadius: radius.full }}
        />
      </View>
      {/* The part of a preview that is locked, shown dimmer. */}
      {readablePages < totalPages && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: `${(readablePages / totalPages) * 100}%`,
            right: 0,
            height: 4,
            backgroundColor: 'rgba(0,0,0,0.45)',
          }}
        />
      )}
      {drag && (
        <View
          pointerEvents="none"
          style={{ position: 'absolute', bottom: 30, left: `${drag.fraction * 100}%`, transform: [{ translateX: -28 }] }}
        >
          <View
            style={{
              minWidth: 56,
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: radius.md,
              backgroundColor: color.bone,
              alignItems: 'center',
            }}
          >
            <T v="mono" style={{ color: color.soot }}>
              P. {pageLabel(drag.page)}
            </T>
          </View>
        </View>
      )}
    </View>
  );
}
