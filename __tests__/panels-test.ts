import { zlibSync } from 'fflate';

import { detectPanels, paperLevel, scanOrder } from '@/domain/panels/detect';
import { estimateSkew } from '@/domain/panels/deskew';
import { base64ToBytes, decodePngGray, PngError, type Gray } from '@/domain/panels/png';
import type { NormRect } from '@/domain/types';

// ── Synthetic pages ─────────────────────────────────────────────────────────

const W = 400;
const H = 600;

/** Deterministic PRNG so fixtures never flake. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Panel = [number, number, number, number]; // x0, y0, x1, y1 in pixels

/** A page: paper everywhere, each panel is bordered mid-tone "art". */
function page(panels: Panel[], opts: { paper?: number; art?: 'dark' | 'light'; noise?: number; w?: number; h?: number } = {}): Gray {
  const w = opts.w ?? W;
  const h = opts.h ?? H;
  const paper = opts.paper ?? 255;
  const noise = opts.noise ?? 0;
  const rand = rng(7);
  const data = new Uint8Array(w * h).fill(paper);
  const base = opts.art === 'light' ? 200 : 70;
  for (const [x0, y0, x1, y1] of panels) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const border = x < x0 + 2 || x >= x1 - 2 || y < y0 + 2 || y >= y1 - 2;
        // Art with plenty of structure, like inked drawings.
        const v = border ? (paper > 128 ? 0 : 255) : base + ((x * 7 + y * 13) % 90) + Math.floor(rand() * 20);
        data[y * w + x] = Math.max(0, Math.min(255, v));
      }
    }
  }
  if (noise) for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, data[i] + Math.round((rand() - 0.5) * 2 * noise)));
  return { width: w, height: h, data };
}

const near = (a: NormRect, x0: number, y0: number, x1: number, y1: number, w = W, h = H, tol = 0.03) => {
  expect(Math.abs(a.x - x0 / w)).toBeLessThan(tol);
  expect(Math.abs(a.y - y0 / h)).toBeLessThan(tol);
  expect(Math.abs(a.x + a.w - x1 / w)).toBeLessThan(tol);
  expect(Math.abs(a.y + a.h - y1 / h)).toBeLessThan(tol);
};

const GRID: Panel[] = [
  [20, 20, 195, 290],
  [215, 20, 380, 290],
  [20, 310, 195, 580],
  [215, 310, 380, 580],
];

describe('detectPanels: layouts', () => {
  it('finds a 2×2 grid in reading order (ltr)', () => {
    const p = detectPanels(page(GRID), { direction: 'ltr' });
    expect(p).toHaveLength(4);
    near(p[0], ...GRID[0]);
    near(p[1], ...GRID[1]);
    near(p[2], ...GRID[2]);
    near(p[3], ...GRID[3]);
  });

  it('reads each row right to left for manga (rtl)', () => {
    const p = detectPanels(page(GRID), { direction: 'rtl' });
    expect(p).toHaveLength(4);
    near(p[0], ...GRID[1]);
    near(p[1], ...GRID[0]);
    near(p[2], ...GRID[3]);
    near(p[3], ...GRID[2]);
  });

  it('handles a wide panel over two', () => {
    const layout: Panel[] = [
      [20, 20, 380, 250],
      [20, 270, 195, 580],
      [215, 270, 380, 580],
    ];
    const p = detectPanels(page(layout), { direction: 'ltr' });
    expect(p).toHaveLength(3);
    layout.forEach((l, i) => near(p[i], ...l));
  });

  it('handles a tall panel beside a stack, in both reading directions', () => {
    const layout: Panel[] = [
      [20, 20, 190, 580], // tall left
      [210, 20, 380, 280], // right top
      [210, 300, 380, 580], // right bottom
    ];
    const ltr = detectPanels(page(layout), { direction: 'ltr' });
    expect(ltr).toHaveLength(3);
    near(ltr[0], ...layout[0]);
    near(ltr[1], ...layout[1]);
    near(ltr[2], ...layout[2]);

    const rtl = detectPanels(page(layout), { direction: 'rtl' });
    expect(rtl).toHaveLength(3);
    near(rtl[0], ...layout[1]);
    near(rtl[1], ...layout[2]);
    near(rtl[2], ...layout[0]);
  });

  it('handles a column of three strips', () => {
    const layout: Panel[] = [
      [30, 20, 370, 180],
      [30, 200, 370, 390],
      [30, 410, 370, 580],
    ];
    const p = detectPanels(page(layout), { direction: 'ltr' });
    expect(p).toHaveLength(3);
    layout.forEach((l, i) => near(p[i], ...l));
  });

  it('works on black paper (white-on-black pages)', () => {
    const p = detectPanels(page(GRID, { paper: 0, art: 'light' }), { direction: 'ltr' });
    expect(p).toHaveLength(4);
  });

  it('works on cream paper', () => {
    const p = detectPanels(page(GRID, { paper: 232 }), { direction: 'ltr' });
    expect(p).toHaveLength(4);
  });

  it('tolerates scanner and JPEG noise in the gutters', () => {
    const p = detectPanels(page(GRID, { noise: 9 }), { direction: 'ltr' });
    expect(p).toHaveLength(4);
  });

  it('works at other page sizes (landscape spread)', () => {
    const layout: Panel[] = [
      [20, 20, 420, 380],
      [440, 20, 780, 380],
    ];
    const p = detectPanels(page(layout, { w: 800, h: 400 }), { direction: 'ltr' });
    expect(p).toHaveLength(2);
    near(p[0], ...layout[0], 800, 400);
    near(p[1], ...layout[1], 800, 400);
  });

  it('pads panels slightly so borders stay in frame, within the page', () => {
    const [first] = detectPanels(page(GRID), { direction: 'ltr' });
    expect(first.x).toBeGreaterThanOrEqual(0);
    expect(first.y).toBeGreaterThanOrEqual(0);
    expect(first.x).toBeLessThan(20 / W);
    for (const p of detectPanels(page(GRID), { direction: 'ltr' })) {
      expect(p.x + p.w).toBeLessThanOrEqual(1);
      expect(p.y + p.h).toBeLessThanOrEqual(1);
    }
  });

  it('is deterministic', () => {
    const g = page(GRID, { noise: 6 });
    expect(detectPanels(g, { direction: 'ltr' })).toEqual(detectPanels(g, { direction: 'ltr' }));
  });
});

describe('detectPanels: declines what it cannot explain', () => {
  it('returns nothing for full-bleed art', () => {
    expect(detectPanels(page([[0, 0, W, H]]), { direction: 'ltr' })).toEqual([]);
  });

  it('returns nothing for a blank page', () => {
    expect(detectPanels(page([]), { direction: 'ltr' })).toEqual([]);
  });

  it('returns nothing for a page of text lines', () => {
    const lines: Panel[] = [];
    for (let y = 40; y < 560; y += 18) lines.push([40, y, 360, y + 11]);
    expect(detectPanels(page(lines, { art: 'dark' }), { direction: 'ltr' })).toEqual([]);
  });

  it('ignores slivers and specks between real panels', () => {
    const layout: Panel[] = [...GRID, [190, 296, 210, 304]];
    const p = detectPanels(page(layout), { direction: 'ltr' });
    // The speck sits in the crossing of the gutters; the four panels remain.
    expect(p.length).toBeGreaterThanOrEqual(4);
    expect(p.length).toBeLessThanOrEqual(5);
  });

  it('does not crash on a diagonal gutter and still returns sane rects', () => {
    const g = page([[20, 20, 380, 580]]);
    // Cut a diagonal white gutter through the art.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.abs(x - (60 + y * 0.5)) < 9) g.data[y * W + x] = 255;
    const p = detectPanels(g, { direction: 'ltr' });
    for (const r of p) {
      expect(r.w).toBeGreaterThan(0);
      expect(r.h).toBeGreaterThan(0);
      expect(r.x + r.w).toBeLessThanOrEqual(1);
    }
  });

  it('returns nothing for a tiny thumbnail', () => {
    expect(detectPanels({ width: 16, height: 16, data: new Uint8Array(256) }, { direction: 'ltr' })).toEqual([]);
  });

  it('keeps a single bordered panel with margins', () => {
    const p = detectPanels(page([[60, 80, 340, 520]]), { direction: 'ltr' });
    expect(p).toHaveLength(1);
    near(p[0], 60, 80, 340, 520);
  });

  it('has no pathological slowdown (jest transform overhead included; ~13 ms in plain Node)', () => {
    const big = page(
      [
        [24, 24, 230, 340],
        [250, 24, 456, 340],
        [24, 360, 456, 696],
      ],
      { w: 480, h: 720, noise: 5 },
    );
    const t0 = Date.now();
    for (let i = 0; i < 10; i++) detectPanels(big, { direction: 'ltr' });
    expect((Date.now() - t0) / 10).toBeLessThan(900);
  });
});

describe('detectPanels: skewed scans', () => {
  /** Rotate a page like a crooked scanner bed: ideal page in, tilted page out. */
  const tilt = (g: Gray, deg: number, paper: number): Gray => {
    const { width: w, height: h } = g;
    const out = new Uint8Array(w * h).fill(paper);
    const c = Math.cos((deg * Math.PI) / 180);
    const s = Math.sin((deg * Math.PI) / 180);
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // inverse map: where in the ideal page does this tilted pixel come from?
        const dx = x - cx;
        const dy = y - cy;
        const sx = Math.round(cx + dx * c + dy * s);
        const sy = Math.round(cy - dx * s + dy * c);
        if (sx >= 0 && sy >= 0 && sx < w && sy < h) out[y * w + x] = g.data[sy * w + sx];
      }
    }
    return { width: w, height: h, data: out };
  };

  it.each([0.6, -0.9, 1.4, -2])('finds the grid on a page tilted %p°', (deg) => {
    const p = detectPanels(tilt(page(GRID), deg, 255), { direction: 'ltr' });
    expect(p).toHaveLength(4);
    // Boxes are the bounding boxes of the tilted panels: close, a little larger.
    near(p[0], ...GRID[0], W, H, 0.06);
    near(p[3], ...GRID[3], W, H, 0.06);
  });

  it('does not invent a tilt on a straight page', () => {
    const p = detectPanels(page(GRID), { direction: 'ltr' });
    near(p[0], ...GRID[0], W, H, 0.02);
  });
});

describe('estimateSkew', () => {
  it('is zero for sparse or empty masks', () => {
    expect(estimateSkew(new Uint8Array(100 * 100), 100, 100)).toBe(0);
  });
});

describe('paperLevel', () => {
  it('finds white, black and cream paper from the border', () => {
    expect(paperLevel(page(GRID))).toBeCloseTo(255, 0);
    expect(paperLevel(page(GRID, { paper: 0, art: 'light' }))).toBeCloseTo(0, 0);
    expect(paperLevel(page(GRID, { paper: 232 }))).toBeCloseTo(232, 0);
  });
});

describe('scanOrder', () => {
  it('starts at the reader and fans outward', () => {
    expect(scanOrder(2, 6)).toEqual([2, 3, 1, 4, 0, 5]);
    expect(scanOrder(0, 4)).toEqual([0, 1, 2, 3]);
    expect(scanOrder(3, 4)).toEqual([3, 2, 1, 0]);
  });

  it('visits every page exactly once and clamps a bad start', () => {
    const o = scanOrder(99, 5);
    expect([...o].sort()).toEqual([0, 1, 2, 3, 4]);
    expect(o[0]).toBe(4);
    expect(scanOrder(0, 0)).toEqual([]);
  });
});

// ── PNG decoding ────────────────────────────────────────────────────────────

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, body: number[] | Uint8Array): number[] {
  // CRC is not checked by the decoder, so tests write zeros.
  return [...be32(body.length), ...type.split('').map((c) => c.charCodeAt(0)), ...body, 0, 0, 0, 0];
}

function png(width: number, height: number, colorType: number, scan: number[][], opts: { depth?: number; interlace?: number } = {}): Uint8Array {
  const raw = new Uint8Array(scan.reduce((n, r) => n + r.length, 0));
  let o = 0;
  for (const r of scan) {
    raw.set(r, o);
    o += r.length;
  }
  const ihdr = [...be32(width), ...be32(height), opts.depth ?? 8, colorType, 0, 0, opts.interlace ?? 0];
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', ihdr), ...chunk('IDAT', zlibSync(raw)), ...chunk('IEND', [])]);
}

describe('decodePngGray', () => {
  it('decodes 8-bit gray', () => {
    const g = decodePngGray(png(3, 2, 0, [[0, 10, 20, 30], [0, 40, 50, 60]]));
    expect([g.width, g.height]).toEqual([3, 2]);
    expect(Array.from(g.data)).toEqual([10, 20, 30, 40, 50, 60]);
  });

  it('converts RGB and RGBA to luma, and puts transparency over white paper', () => {
    const rgb = decodePngGray(png(2, 1, 2, [[0, 255, 255, 255, 0, 0, 0]]));
    expect(Array.from(rgb.data)).toEqual([255, 0]);
    const red = decodePngGray(png(1, 1, 2, [[0, 255, 0, 0]]));
    expect(red.data[0]).toBeGreaterThan(70);
    expect(red.data[0]).toBeLessThan(80);
    const rgba = decodePngGray(png(2, 1, 6, [[0, 0, 0, 0, 255, 0, 0, 0, 0]]));
    expect(Array.from(rgba.data)).toEqual([0, 255]); // opaque black, fully transparent
    const ga = decodePngGray(png(2, 1, 4, [[0, 0, 255, 0, 0]]));
    expect(Array.from(ga.data)).toEqual([0, 255]);
  });

  it('undoes every scanline filter (sub, up, average, Paeth)', () => {
    // Original rows (gray 8-bit, width 4):
    const rows = [
      [10, 20, 30, 40],
      [12, 25, 33, 47],
      [20, 20, 20, 20],
      [100, 90, 80, 70],
    ];
    const clamp = (n: number) => (n + 256) & 255;
    const paeth = (a: number, b: number, c: number) => {
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
    };
    const enc = (y: number, filter: number) =>
      [
        filter,
        ...rows[y].map((v, x) => {
          const a = x > 0 ? rows[y][x - 1] : 0;
          const b = y > 0 ? rows[y - 1][x] : 0;
          const c = x > 0 && y > 0 ? rows[y - 1][x - 1] : 0;
          const pred = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, c) : 0;
          return clamp(v - pred);
        }),
      ];
    const g = decodePngGray(png(4, 4, 0, [enc(0, 1), enc(1, 2), enc(2, 3), enc(3, 4)]));
    expect(Array.from(g.data)).toEqual(rows.flat());
  });

  it('rejects what it cannot read, with a PngError', () => {
    expect(() => decodePngGray(new Uint8Array([1, 2, 3]))).toThrow(PngError);
    expect(() => decodePngGray(png(2, 2, 0, [[0, 1, 2], [0, 3, 4]], { depth: 16 }))).toThrow(/bit depth/);
    expect(() => decodePngGray(png(2, 2, 3, [[0, 1, 2], [0, 3, 4]]))).toThrow(/color type/);
    expect(() => decodePngGray(png(2, 2, 0, [[0, 1, 2], [0, 3, 4]], { interlace: 1 }))).toThrow(/Interlaced/);
    expect(() => decodePngGray(png(5000, 2, 0, [[0], [0]]))).toThrow(/size/);
    const ok = png(2, 1, 0, [[0, 1, 2]]);
    expect(() => decodePngGray(ok.subarray(0, ok.length - 20))).toThrow(PngError);
    expect(() => decodePngGray(png(4, 4, 0, [[0, 1, 2, 3, 4]]))).toThrow(/Short/);
  });
});

describe('base64ToBytes', () => {
  it('decodes standard, URL-safe, unpadded and data-URI input', () => {
    const bytes = Uint8Array.from([0, 250, 251, 252, 253, 254, 255, 1]);
    const std = Buffer.from(bytes).toString('base64');
    expect(Array.from(base64ToBytes(std))).toEqual(Array.from(bytes));
    expect(Array.from(base64ToBytes(std.replace(/=+$/, '')))).toEqual(Array.from(bytes));
    expect(Array.from(base64ToBytes(std.replace(/\+/g, '-').replace(/\//g, '_')))).toEqual(Array.from(bytes));
    expect(Array.from(base64ToBytes(`data:image/png;base64,${std}`))).toEqual(Array.from(bytes));
    expect(Array.from(base64ToBytes(std.slice(0, 4) + '\n' + std.slice(4)))).toEqual(Array.from(bytes));
  });

  it('rejects junk', () => {
    expect(() => base64ToBytes('abc$')).toThrow(PngError);
  });
});
