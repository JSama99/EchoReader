# Automatic panel detection

Imported comics (CBZ, PDF, images) carry no panel data, so Sigil View could not frame them. v0.3 finds panels on the reader's device and feeds them to the same Sigil camera the Flame Sigil chapters use.

## Pipeline

```
page file ──► expo-image-manipulator ──► 320 px PNG ──► decodePngGray ──► detectPanels ──► NormRect[]
 (device)     (native: decode + shrink)   (base64)     (domain/panels/png)  (domain/panels/detect)
                      services/panel-scan.ts                                       │
                                                                  state: setPanels ◄┘  (persisted per page)
```

- `src/services/panel-scan.ts`: asks the platform image engine for a 320 px PNG (off the JS thread), decodes it, and runs the detector. Works on iOS, Android and web with no native code of ours.
- `src/state/panel-scan.ts` (`usePanelScan`): background loop mounted by the reader. Scans nearest-first (`scanOrder`), saves every 4 pages (the first page at once), yields between pages, skips pages already scanned by the current algorithm.
- `src/domain/panels/png.ts`: minimal 8-bit PNG → luma decoder (gray, gray+alpha, RGB, RGBA; all five filters; hard size limits). Anything unsupported throws `PngError`, which the service treats as "no panels".
- `src/domain/panels/deskew.ts`: scan-tilt estimation and correction.
- `src/domain/panels/detect.ts`: the detector.

## Algorithm

1. **Paper colour** from the outer ring of the page (dominant bin), so white, cream and black paper all work.
2. **Ink mask**: pixels more than 36 grey levels from paper.
3. **Skew**: ink is pooled 2×2 and projected at candidate angles (coarse ±2.4° in 0.8° steps, then 0.2° around the best); the angle where row and column ink profiles are sharpest wins, only if it beats "no rotation" by 12%. The thumbnail is straightened and rectangles are mapped back as bounding boxes.
4. **XY-cut**: trim a region to its ink; split along full-length empty rows (gutters of at least 1.4% of the short side) when any exist, else along empty columns; recurse (depth ≤ 8). Gutters tolerate 1.2% stray ink (JPEG and scanner noise).
5. **Order**: rows top to bottom; columns left to right, or right to left for `rtl` comics. Because the cut is hierarchical, "tall panel beside a stack" reads correctly in both directions.
6. **Filter**: drop leaves under 2% of the page or thinner than 6%; more than 14 panels, or panels holding under 85% of the page's ink, means the layout was not understood (a page of text lines splits into slivers) and the page returns nothing. A single panel covering 70% or more of the page is the page, and returns nothing.
7. **Pad** each rectangle by 0.6% so borders stay in frame.

Output is normalised rectangles in reading order; `[]` means "step through this page whole".

## What it does not do (by design)

- **Borderless or bleeding layouts**: panels that run edge to edge with no gutter between them have no gutter to find. Returns `[]`.
- **Diagonal or irregular gutters**: the cut needs straight, full-length gutters. Returns the larger enclosing region or `[]`.
- **Thin black gutters on dark art** (some manga splash pages) look like art, not gutters. Returns `[]` or one large panel.
- **Overlapping or inset panels** (Flame Sigil's own splash-with-insets style) are authored by hand in the manifest, not detected.
- **Text-only pages** return `[]`.

All of these fall back to whole-page reading, the behaviour imported comics had before v0.3.

## Results

Unit suite: `__tests__/panels-test.ts` (34 tests) and `__tests__/local-panels-test.ts` (11).

Stress set (not committed; generated during development): 80 random conventional layouts (1 to 4 panels, 2 to 3 levels of nesting, white, cream and black paper, 30% right-to-left) built by cropping the 26 real Flame Sigil pages into panels with borders and gutters, each saved at 480×720 and scored by IoU ≥ 0.85 per panel.

| Variant | Pages | Exact (panel count and every box) |
|---|---|---|
| Clean | 80 | 80 |
| JPEG quality 30 | 80 | 80 |
| Scanner skew 0.7° | 80 | 80 |
| Scanner skew 1.2° | 80 | 80 |
| Real full pages from the book (expected: none) | 20 | 20 |
| **Total** | **340** | **340 exact: 0 false panels, 0 missed** |

Before skew correction the same set scored 48/80 at 0.7° and 15/80 at 1.2° (mostly by declining). End to end in a browser: a 6-page CBZ imported, panels found on 5 pages (3, 3, 2, 3, 4) and none on the splash page, exactly matching how it was built; Sigil View stepped through them in order.

**Caveat.** The stress set is built from the project's own inked art on clean gutters. It shows the algorithm is correct on gutter-separated layouts and robust to noise and tilt. It is not a measurement of accuracy on commercial comics, which have more irregular layouts; expect more "no panels" results there, not wrong ones, because of the conservative filters. Report comics where it misses and they become test cases.

## Performance

13 ms per page in Node at 480 px, about 6 ms at the 320 px used on device. Hermes (no JIT) is slower, so work is capped by the small thumbnail, one page at a time, with a 24 ms pause between pages. A 200-page comic is scanned in the background in the time it takes to read the first few pages.

## Check on device (TestFlight)

- Import a CBZ; the reader opens at once and **Reading ⚙ → Detect panels** shows progress, then "Panels found on N of M pages".
- Switch to Sigil View; panels step in order, rtl for manga.
- Scroll/Pages feel the same during scanning (no stutter).
- A comic where no panels are found simply has no Sigil View option.
- Toggle Detect panels off: Sigil View disappears for imported comics; on again: it returns without rescanning.
- Rescan clears and redoes the comic.

## Versioning

`PANEL_ALGO_VERSION` (in `detect.ts`) is stored with each comic's results. Changing the algorithm means bumping it: stored results from an older version are ignored and the comic is rescanned the next time it is opened. Late results from an older worker are dropped by the reducer.

Panel order depends on reading direction, so changing a comic's direction (publication details) clears its found panels and the next open rescans in the new order. Results carry the direction they were found under, so a scan that was still running when the direction changed cannot save the old order.
