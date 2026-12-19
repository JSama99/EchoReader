import type { NormRect, ReadingDirection } from '../types';

import { derotate, estimateSkew, mapBack } from './deskew';
import type { Gray } from './png';

/**
 * Automatic panel detection for imported comics.
 *
 * Works on a small grayscale thumbnail of one page. The method is the classic
 * recursive XY-cut: find the page background (paper colour from the border),
 * then repeatedly split a region along full-length background "gutters",
 * rows first, then columns, until nothing splits. Leaves are panels, ordered
 * the way the book is read (rows top to bottom; within a row left to right,
 * or right to left for manga).
 *
 * It is deliberately conservative. Anything it cannot explain well (full
 * bleed art, borderless layouts, diagonal gutters, text pages) returns no
 * panels, and Sigil View then steps through that page whole, exactly as it
 * does for any page without panel data. A wrong guess costs the reader more
 * than no guess.
 *
 * Pure and deterministic: same pixels in, same panels out.
 */

/** Bump when the algorithm changes so stored results are recomputed. */
export const PANEL_ALGO_VERSION = 2;

/** Gray distance from the paper colour that counts as ink. */
const INK_TOLERANCE = 36;
/** Share of a line allowed to be ink and still count as gutter (scanner/JPEG noise). */
const NOISE = 0.012;
/** Minimum gutter thickness, as a share of the page's shorter side. */
const MIN_GUTTER = 0.014;
/** A panel smaller than this share of the page, or thinner than MIN_SIDE, is noise. */
const MIN_AREA = 0.02;
const MIN_SIDE = 0.06;
/** Share of the page's ink the kept panels must contain, else the layout isn't understood. */
const MIN_COVERAGE = 0.85;
/** A lone panel covering this much of the page is just the page (not worth a camera move). */
const WHOLE_PAGE = 0.7;
const MAX_PANELS = 14;
const MAX_DEPTH = 8;
/** Outward padding so the camera keeps the panel's border, in thumbnail pixels per side share. */
const PAD = 0.006;

type Box = { x0: number; y0: number; x1: number; y1: number }; // half-open

export type DetectOptions = { direction: ReadingDirection };

/** Dominant paper colour, from the outer ring of the page. */
export function paperLevel(g: Gray): number {
  const ring = Math.max(1, Math.round(0.02 * Math.min(g.width, g.height)));
  const bins = new Uint32Array(16);
  const sums = new Float64Array(16);
  const take = (v: number) => {
    const b = v >> 4;
    bins[b]++;
    sums[b] += v;
  };
  for (let y = 0; y < g.height; y++) {
    const edgeY = y < ring || y >= g.height - ring;
    for (let x = 0; x < g.width; x++) {
      if (edgeY || x < ring || x >= g.width - ring) take(g.data[y * g.width + x]);
    }
  }
  let best = 0;
  for (let b = 1; b < 16; b++) if (bins[b] > bins[best]) best = b;
  return sums[best] / Math.max(1, bins[best]);
}

export function detectPanels(g: Gray, opts: DetectOptions): NormRect[] {
  if (g.width < 32 || g.height < 32) return [];
  const paper = paperLevel(g);
  const skew = estimateSkew(inkMask(g, paper), g.width, g.height);
  if (skew === 0) return detectAligned(g, paper, opts);
  const found = detectAligned(derotate(g, skew, paper), paper, opts);
  return mapBack(found, skew, g.width, g.height);
}

/** 1 where a pixel differs from the paper colour by more than the ink tolerance. */
function inkMask(g: Gray, paper: number): Uint8Array {
  const mask = new Uint8Array(g.width * g.height);
  for (let i = 0; i < mask.length; i++) if (Math.abs(g.data[i] - paper) > INK_TOLERANCE) mask[i] = 1;
  return mask;
}

/** Detection on a page whose gutters are already horizontal and vertical. */
function detectAligned(g: Gray, paper: number, opts: DetectOptions): NormRect[] {
  const { width: w, height: h } = g;
  const minGap = Math.max(3, Math.round(MIN_GUTTER * Math.min(w, h)));

  // Which pixels are ink. Everything below reads this mask.
  const mask = inkMask(g, paper);
  let totalInk = 0;
  for (let i = 0; i < mask.length; i++) totalInk += mask[i];
  if (totalInk === 0) return [];

  type Profile = { rows: Uint32Array; cols: Uint32Array };
  /** Ink pixels per row and per column of a box, in one pass. */
  const profile = (b: Box): Profile => {
    const rows = new Uint32Array(b.y1 - b.y0);
    const cols = new Uint32Array(b.x1 - b.x0);
    for (let y = b.y0; y < b.y1; y++) {
      const base = y * w;
      let n = 0;
      for (let x = b.x0; x < b.x1; x++) {
        if (mask[base + x]) {
          n++;
          cols[x - b.x0]++;
        }
      }
      rows[y - b.y0] = n;
    }
    return { rows, cols };
  };

  /** Shrink a box to its ink, so margins are never mistaken for gutters. */
  const trim = (b: Box, p: Profile): Box | null => {
    const rowLimit = NOISE * (b.x1 - b.x0);
    const colLimit = NOISE * (b.y1 - b.y0);
    let y0 = 0;
    let y1 = p.rows.length;
    let x0 = 0;
    let x1 = p.cols.length;
    while (y0 < y1 && p.rows[y0] <= rowLimit) y0++;
    while (y1 > y0 && p.rows[y1 - 1] <= rowLimit) y1--;
    while (x0 < x1 && p.cols[x0] <= colLimit) x0++;
    while (x1 > x0 && p.cols[x1 - 1] <= colLimit) x1--;
    if (y1 - y0 < 2 || x1 - x0 < 2) return null;
    return { x0: b.x0 + x0, y0: b.y0 + y0, x1: b.x0 + x1, y1: b.y0 + y1 };
  };

  /** Interior runs of near-empty lines at least `minGap` long: [start, end) offsets. */
  const gutters = (p: Uint32Array, limit: number): [number, number][] => {
    const runs: [number, number][] = [];
    let start = -1;
    for (let i = 0; i <= p.length; i++) {
      const empty = i < p.length && p[i] <= limit;
      if (empty && start < 0) start = i;
      if (!empty && start >= 0) {
        if (i - start >= minGap && start > 0 && i < p.length) runs.push([start, i]);
        start = -1;
      }
    }
    return runs;
  };

  const leaves: Box[] = [];
  const cut = (region: Box, depth: number, known?: Profile) => {
    const first = known ?? profile(region);
    const b = trim(region, first);
    if (!b) return;
    const sameBox = b.x0 === region.x0 && b.x1 === region.x1 && b.y0 === region.y0 && b.y1 === region.y1;
    const p = sameBox ? first : profile(b);
    if (depth < MAX_DEPTH) {
      const hs = gutters(p.rows, NOISE * (b.x1 - b.x0));
      if (hs.length) {
        let from = b.y0;
        for (const [s, e] of hs) {
          cut({ ...b, y0: from, y1: b.y0 + s }, depth + 1);
          from = b.y0 + e;
        }
        cut({ ...b, y0: from }, depth + 1);
        return;
      }
      const vs = gutters(p.cols, NOISE * (b.y1 - b.y0));
      if (vs.length) {
        const bands: Box[] = [];
        let from = b.x0;
        for (const [s, e] of vs) {
          bands.push({ ...b, x0: from, x1: b.x0 + s });
          from = b.x0 + e;
        }
        bands.push({ ...b, x0: from });
        if (opts.direction === 'rtl') bands.reverse();
        for (const band of bands) cut(band, depth + 1);
        return;
      }
    }
    leaves.push(b);
  };
  cut({ x0: 0, y0: 0, x1: w, y1: h }, 0);

  const pageArea = w * h;
  const kept = leaves.filter((b) => {
    const bw = b.x1 - b.x0;
    const bh = b.y1 - b.y0;
    return (bw * bh) / pageArea >= MIN_AREA && bw / w >= MIN_SIDE && bh / h >= MIN_SIDE;
  });
  if (kept.length === 0 || kept.length > MAX_PANELS) return [];

  // The panels must hold nearly all the page's ink, or we misunderstood the layout
  // (a page of text lines splits into slivers that fail the size filter above).
  let keptInk = 0;
  for (const b of kept) {
    for (let y = b.y0; y < b.y1; y++) {
      const base = y * w;
      for (let x = b.x0; x < b.x1; x++) keptInk += mask[base + x];
    }
  }
  if (keptInk / totalInk < MIN_COVERAGE) return [];

  if (kept.length === 1) {
    const b = kept[0];
    if (((b.x1 - b.x0) * (b.y1 - b.y0)) / pageArea >= WHOLE_PAGE) return [];
  }

  const px = Math.max(1, Math.round(PAD * w));
  const py = Math.max(1, Math.round(PAD * h));
  return kept.map((b) => {
    const x0 = Math.max(0, b.x0 - px);
    const y0 = Math.max(0, b.y0 - py);
    const x1 = Math.min(w, b.x1 + px);
    const y1 = Math.min(h, b.y1 + py);
    return { x: round(x0 / w), y: round(y0 / h), w: round((x1 - x0) / w), h: round((y1 - y0) / h) };
  });
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Pages to scan, nearest the reader first: i, i+1, i-1, i+2, i-2, … */
export function scanOrder(current: number, total: number): number[] {
  if (total <= 0) return [];
  const start = Math.min(Math.max(0, current), total - 1);
  const out = [start];
  for (let d = 1; out.length < total; d++) {
    if (start + d < total) out.push(start + d);
    if (start - d >= 0) out.push(start - d);
  }
  return out;
}
