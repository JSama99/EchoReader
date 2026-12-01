/**
 * Zoom geometry shared by every platform's zoom surface. Pure and tested.
 *
 * A zoom surface shows content of size `content` inside a viewport `view`.
 * At zoom `z` with scroll offset `offset`, content smaller than the viewport
 * is centered (inset), as UIScrollView does with centerContent.
 */

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

export const MAX_ZOOM = 5;
export const DOUBLE_TAP_ZOOM = 2.5;
/** Two taps closer together than this (ms) are a double tap. */
export const DOUBLE_TAP_MS = 280;
/** Above this, the surface counts as zoomed (paging off, panel resets apply). */
export const ZOOMED_EPSILON = 1.01;

/** Inset that centers scaled content smaller than the viewport. */
export function centeringInset(view: Size, content: Size, z: number): Point {
  return {
    x: Math.max(0, (view.width - content.width * z) / 2),
    y: Math.max(0, (view.height - content.height * z) / 2),
  };
}

/** Viewport point (relative to the surface's top-left) → unscaled content point. */
export function contentPoint(touch: Point, offset: Point, z: number, view: Size, content: Size): Point {
  const inset = centeringInset(view, content, z);
  const x = (offset.x + touch.x - inset.x) / z;
  const y = (offset.y + touch.y - inset.y) / z;
  return {
    x: Math.min(content.width, Math.max(0, x)),
    y: Math.min(content.height, Math.max(0, y)),
  };
}

/**
 * The content rectangle to show so that zooming to `z` keeps `p` centered,
 * clamped inside the content. This is what UIScrollView.zoomToRect expects.
 */
export function zoomRectAround(p: Point, z: number, view: Size, content: Size): Rect {
  const width = Math.min(content.width, view.width / z);
  const height = Math.min(content.height, view.height / z);
  const x = Math.min(content.width - width, Math.max(0, p.x - width / 2));
  const y = Math.min(content.height - height, Math.max(0, p.y - height / 2));
  return { x, y, width, height };
}

/**
 * The rectangle that returns UIScrollView.zoomToRect to exactly 1×.
 * zoomToRect fits the rectangle to the viewport, so it must be viewport-sized:
 * passing the content bounds instead would zoom content smaller than the
 * viewport (fit-page padding) to above 1× and leave the reader "zoomed".
 * Keeps `p` (a content point) in view when the content is larger than the
 * viewport, clamped so the result never shows past the content edge.
 */
export function unzoomRect(p: Point, view: Size, content: Size): Rect {
  const x = Math.min(Math.max(0, content.width - view.width), Math.max(0, p.x - view.width / 2));
  const y = Math.min(Math.max(0, content.height - view.height), Math.max(0, p.y - view.height / 2));
  return { x, y, width: view.width, height: view.height };
}

/**
 * Separates single taps from double taps. A single tap is delivered after the
 * double-tap window passes; a second tap inside it cancels the single tap.
 */
export function createTapClassifier(onSingle: () => void, onDouble: (p: Point) => void, windowMs = DOUBLE_TAP_MS) {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    tap(p: Point, now: number) {
      if (timer && now - last < windowMs) {
        clearTimeout(timer);
        timer = null;
        last = 0;
        onDouble(p);
        return;
      }
      last = now;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onSingle();
      }, windowMs);
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
