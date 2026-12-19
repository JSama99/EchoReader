import type { NormRect } from '../types';

import type { Gray } from './png';

/**
 * Scan-skew correction for panel detection.
 *
 * Scanned comics are rarely perfectly square to the scanner, and a gutter that
 * drifts a few pixels across the page is no longer an empty row. We estimate
 * the tilt from the page's own ink (straight gutters and borders make the row
 * and column ink profiles sharpest at the true angle), straighten a copy of
 * the thumbnail, detect on that, and map the rectangles back.
 *
 * Convention: skew θ (degrees) means the page was rotated by θ about its
 * centre, clockwise on screen (y grows downward). `derotate` undoes it.
 */

/** Largest tilt considered. Beyond this a page is deliberately angled art. */
export const MAX_SKEW = 2.5;
/** Coarse search step, then a fine pass around the winner. */
const COARSE = 0.8;
const FINE = 0.2;
/** The straightest angle must beat "no rotation" by this much to be believed. */
const MIN_GAIN = 1.12;
const MIN_ANGLE = 0.2;

const RAD = Math.PI / 180;

/** Estimate page skew in degrees from an ink mask (1 = ink); 0 when not clearly skewed. */
export function estimateSkew(mask: Uint8Array, w: number, h: number): number {
  // Pool 2×2 (any ink): tilt is global, so half resolution is plenty and a quarter of the work.
  // Every pooled pixel is used: thinning the samples aliases against the pixel grid.
  const pw = Math.ceil(w / 2);
  const ph = Math.ceil(h / 2);
  const cx = pw / 2;
  const cy = ph / 2;
  const xs = new Float32Array(pw * ph);
  const ys = new Float32Array(pw * ph);
  let n = 0;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const x2 = x * 2;
      const y2 = y * 2;
      const hit =
        mask[y2 * w + x2] ||
        (x2 + 1 < w && mask[y2 * w + x2 + 1]) ||
        (y2 + 1 < h && mask[(y2 + 1) * w + x2]) ||
        (x2 + 1 < w && y2 + 1 < h && mask[(y2 + 1) * w + x2 + 1]);
      if (hit) {
        xs[n] = x - cx;
        ys[n] = y - cy;
        n++;
      }
    }
  }
  if (n < 200) return 0;

  const size = Math.ceil(Math.hypot(pw, ph)) + 2;
  const offset = size / 2;
  const rowBins = new Float64Array(size);
  const colBins = new Float64Array(size);

  const score = (deg: number): number => {
    const c = Math.cos(deg * RAD);
    const s = Math.sin(deg * RAD);
    rowBins.fill(0);
    colBins.fill(0);
    for (let i = 0; i < n; i++) {
      // Position in the un-rotated (ideal) page.
      rowBins[Math.round(-xs[i] * s + ys[i] * c + offset)]++;
      colBins[Math.round(xs[i] * c + ys[i] * s + offset)]++;
    }
    let sharp = 0;
    for (let i = 1; i < size; i++) {
      const dr = rowBins[i] - rowBins[i - 1];
      const dc = colBins[i] - colBins[i - 1];
      sharp += dr * dr + dc * dc;
    }
    return sharp;
  };

  const seen = new Map<number, number>();
  const at = (deg: number) => {
    const key = Math.round(deg * 100) / 100;
    let v = seen.get(key);
    if (v === undefined) {
      v = score(key);
      seen.set(key, v);
    }
    return v;
  };
  const base = at(0);
  let best = 0;
  let bestScore = base;
  const consider = (deg: number) => {
    if (Math.abs(deg) > MAX_SKEW + 1e-9) return;
    const sc = at(deg);
    if (sc > bestScore) {
      bestScore = sc;
      best = Math.round(deg * 100) / 100;
    }
  };
  for (let d = -MAX_SKEW; d <= MAX_SKEW + 1e-9; d += COARSE) consider(d);
  const centre = best;
  for (let d = centre - COARSE; d <= centre + COARSE + 1e-9; d += FINE) consider(d);
  if (Math.abs(best) < MIN_ANGLE || bestScore < base * MIN_GAIN) return 0;
  return best;
}

/** Forward map: a point of the ideal page → where it sits in the skewed page. */
function forward(x: number, y: number, cx: number, cy: number, c: number, s: number): [number, number] {
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

/** The ideal (straight) page, sampled bilinearly from the skewed one; edges fill with `paper`. */
export function derotate(g: Gray, deg: number, paper: number): Gray {
  const { width: w, height: h, data } = g;
  const out = new Uint8Array(w * h);
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [sx, sy] = forward(x, y, cx, cy, c, s);
      if (sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) {
        out[y * w + x] = paper;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const top = data[y0 * w + x0] * (1 - fx) + data[y0 * w + x1] * fx;
      const bot = data[y1 * w + x0] * (1 - fx) + data[y1 * w + x1] * fx;
      out[y * w + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }
  return { width: w, height: h, data: out };
}

/** Rectangles found on the straightened page → bounding boxes on the original page. */
export function mapBack(rects: NormRect[], deg: number, w: number, h: number): NormRect[] {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return rects.map((r) => {
    const corners: [number, number][] = [
      [r.x * w, r.y * h],
      [(r.x + r.w) * w, r.y * h],
      [r.x * w, (r.y + r.h) * h],
      [(r.x + r.w) * w, (r.y + r.h) * h],
    ];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [px, py] of corners) {
      const [mx, my] = forward(px, py, cx, cy, c, s);
      x0 = Math.min(x0, mx);
      y0 = Math.min(y0, my);
      x1 = Math.max(x1, mx);
      y1 = Math.max(y1, my);
    }
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(w, x1);
    y1 = Math.min(h, y1);
    return { x: r3(x0 / w), y: r3(y0 / h), w: r3((x1 - x0) / w), h: r3((y1 - y0) / h) };
  });
}
