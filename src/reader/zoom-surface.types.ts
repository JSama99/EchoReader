import type { ReactNode } from 'react';

export type ZoomSurfaceProps = {
  /** Viewport size. */
  width: number;
  height: number;
  /** Unzoomed content size (may exceed the viewport for fit width / height). */
  contentWidth: number;
  contentHeight: number;
  children: ReactNode;
  /** Single tap on the content (delayed by the double-tap window when doubleTapZoom is on). */
  onTap?: () => void;
  doubleTapZoom?: boolean;
  onZoomChange?: (zoomed: boolean) => void;
  /** Changing this value returns the surface to 1×. */
  resetKey?: string | number;
  enabled?: boolean;
  reduceMotion?: boolean;
};
