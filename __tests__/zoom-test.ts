import { centeringInset, contentPoint, createTapClassifier, DOUBLE_TAP_MS, unzoomRect, zoomRectAround } from '@/domain/zoom';

const view = { width: 400, height: 800 };

describe('zoom geometry', () => {
  it('centers content smaller than the viewport, as UIScrollView centerContent does', () => {
    expect(centeringInset(view, { width: 368, height: 552 }, 1)).toEqual({ x: 16, y: 124 });
    expect(centeringInset(view, { width: 368, height: 552 }, 2)).toEqual({ x: 0, y: 0 });
  });

  it('maps a touch to the unzoomed content point, accounting for inset, offset and scale', () => {
    const content = { width: 368, height: 552 };
    // Unzoomed: the inset is subtracted.
    expect(contentPoint({ x: 200, y: 400 }, { x: 0, y: 0 }, 1, view, content)).toEqual({ x: 184, y: 276 });
    // Zoomed 2×, scrolled: (offset + touch) / z.
    expect(contentPoint({ x: 100, y: 100 }, { x: 300, y: 200 }, 2, view, content)).toEqual({ x: 200, y: 150 });
    // Clamped to the content.
    expect(contentPoint({ x: 0, y: 0 }, { x: 0, y: 0 }, 1, view, content)).toEqual({ x: 0, y: 0 });
  });

  it('builds the zoom rectangle around a point, clamped inside the content', () => {
    const content = { width: 400, height: 800 };
    expect(zoomRectAround({ x: 200, y: 400 }, 2.5, view, content)).toEqual({ x: 120, y: 240, width: 160, height: 320 });
    // Near the top-left corner the rectangle is pushed back inside.
    expect(zoomRectAround({ x: 10, y: 10 }, 2.5, view, content)).toEqual({ x: 0, y: 0, width: 160, height: 320 });
    // Near the bottom-right corner too.
    expect(zoomRectAround({ x: 399, y: 799 }, 2.5, view, content)).toEqual({ x: 240, y: 480, width: 160, height: 320 });
  });

  it('zooms out with a viewport-sized rectangle, so zoomToRect lands on exactly 1x', () => {
    // zoomToRect scale = min(view.w / rect.w, view.h / rect.h).
    const scaleFor = (r: { width: number; height: number }) => Math.min(view.width / r.width, view.height / r.height);
    // Fit-page content smaller than the viewport (PR #2 review): the content
    // bounds would give 400/368 ≈ 1.087 > ZOOMED_EPSILON and keep paging locked.
    const small = { width: 368, height: 552 };
    expect(scaleFor(small)).toBeGreaterThan(1.01);
    const r = unzoomRect({ x: 300, y: 500 }, view, small);
    expect(r).toEqual({ x: 0, y: 0, width: 400, height: 800 });
    expect(scaleFor(r)).toBe(1);
    // A tall fit-width page keeps the tapped point in view, clamped to the content.
    const tall = { width: 400, height: 2400 };
    expect(unzoomRect({ x: 200, y: 1200 }, view, tall)).toEqual({ x: 0, y: 800, width: 400, height: 800 });
    expect(unzoomRect({ x: 200, y: 2390 }, view, tall)).toEqual({ x: 0, y: 1600, width: 400, height: 800 });
    expect(unzoomRect({ x: 200, y: 10 }, view, tall)).toEqual({ x: 0, y: 0, width: 400, height: 800 });
  });
});

describe('tap classifier', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('delivers a single tap after the double-tap window', () => {
    const single = jest.fn();
    const double = jest.fn();
    const t = createTapClassifier(single, double);
    t.tap({ x: 1, y: 1 }, 1000);
    expect(single).not.toHaveBeenCalled();
    jest.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(single).toHaveBeenCalledTimes(1);
    expect(double).not.toHaveBeenCalled();
  });

  it('turns two quick taps into one double tap at the second point, with no single tap', () => {
    const single = jest.fn();
    const double = jest.fn();
    const t = createTapClassifier(single, double);
    t.tap({ x: 1, y: 1 }, 1000);
    t.tap({ x: 5, y: 6 }, 1200);
    jest.advanceTimersByTime(1000);
    expect(double).toHaveBeenCalledWith({ x: 5, y: 6 });
    expect(single).not.toHaveBeenCalled();
  });

  it('treats slow taps as two singles, and cancel drops a pending tap', () => {
    const single = jest.fn();
    const t = createTapClassifier(single, jest.fn());
    t.tap({ x: 0, y: 0 }, 0);
    jest.advanceTimersByTime(DOUBLE_TAP_MS);
    t.tap({ x: 0, y: 0 }, 1000);
    jest.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(single).toHaveBeenCalledTimes(2);
    t.tap({ x: 0, y: 0 }, 5000);
    t.cancel();
    jest.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(single).toHaveBeenCalledTimes(2);
  });
});
