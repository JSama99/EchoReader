# Test execution report (2026-11-26)

## Automated

| Suite | Tests | Result | Covers |
|---|---|---|---|
| `domain-test` | 32 | pass | positions, spoilers, fragments, POW, Sigil camera, reading mode, time keys |
| `state-test` | 15 | pass | reducer, v1→v2 migration, bookmarks, history, imports, collections, purchases, persistence |
| `commerce-test` | 24 | pass | all access states, trust modes, ledger idempotency, transitions, refunds, serials, trust labels, Embers |
| `catalog-test` | 20 | pass | approved catalog, prices, geometry, manifest validation, signatures, install gate, paid-asset rule, POW parity |
| `import-test` | 15 | pass | sniffing, header sizes, CBZ ordering/metadata, traversal, bombs, lying headers, CRC, limits, encryption, RAR, images |
| `platform-test` | 10 | pass | core reader without metadata, capabilities, fit modes, shelves, analytics privacy, achievements |
| `server-access-test` | 22 | pass | edge-function authorization equals app access in 11 cases × 2 trust modes |
| **Jest total** | **138** (v0.1 tests for the 24 h rule were replaced by the new access tests) | **pass** | |
| `scripts/test-db.mjs` (PostgreSQL via PGlite) | 9 | pass | RLS isolation, no self-granting, drafts hidden, private progress, no `local:` sync, posting disabled, cascade delete, server Embers, serial supply, verified-collectible constraint |
| TypeScript `--noEmit` | n/a | pass | |
| ESLint (expo config, React Compiler rules) | n/a | 0 errors, 0 warnings | |
| Manifest freshness | n/a | up to date | |
| expo-doctor | 18/20 | 2 need network (Expo API, RN Directory); same on baseline | |

Baseline before changes: 57/57 (tag `v0.1.0`).

**Reader and Sigil View pass, v0.2.1 (2026-12-18):** 175 Jest tests pass (27 new: `reader-nav-test` for up-next, the keyboard map, seeking and screen-reader labels; Sigil safe-area framing, full-page steps and swipes in `domain-test`; alt-text validation and catalog mapping in `catalog-test`).

Sigil View bugs found and fixed (each reproduced on the old build first):
- *Full-page mode stepped invisible panels.* With PAGE on, Next moved Panel 1/6 → 2/6 while the screen stayed on the same page, so a page took up to six taps. Full-page mode now steps a page at a time and counts the page as seen (like Pages mode); leaving it returns to that page's first panel.
- *Black flash and slide when crossing a page.* The new page's art loaded only after the step (≈60 ms of black) and the camera glided from the old page's panel onto the new art. Neighbouring pages now stay mounted and decoded; crossing a page cuts the camera and fades the page in (220 ms, none with Reduce Motion or Cut).
- *Panels under the notch and home bar.* Panels were centered in the full screen; they are now framed inside the safe area.
- *Finishing a chapter closed the reader.* Tapping past the last panel now opens the chapter-end sheet.
- *The screen-reader "next" action stopped silently at the end;* it now reaches the end sheet too.

Sigil View improvements: swipe left/right to turn (not while zoomed); tapping or swiping the art tucks the reader chrome away; VoiceOver reads "Page 4, panel 2 of 5" plus the publisher's description.

All modes:
- *Chapter end.* A "Chapter complete" card shows fragments held and Up next: Read the next chapter, Unlock it (paid), or Coming soon (no pages yet). Scroll shows it at the foot of the strip, Pages as a final page, Sigil as a sheet.
- *Seekable progress bar.* Tap or drag to jump to a page, with a page bubble while dragging; locked preview pages are dimmed and can't be reached; screen readers get an adjustable control.
- *Keyboard (web and desktop browsers).* ←/→ follow reading direction (manga advances with ←), Space / Shift+Space, Page Up/Down, Home/End, Esc closes the top sheet then the reader, M toggles the controls. Up/Down keep native scrolling in Scroll mode.
- *Controls fade* in and out (off with Reduce Motion).
- *Alt text.* Optional `alt` on manifest pages and panels feeds every reader's accessibility labels (see `docs/CONTENT.md`).
- *Web fixes found during QA:* returning from the Fragment screen reset Pages to page 1 and could drop the Scroll position (a hidden reader reported scroll offset 0); fixed by ignoring zero-size layout and scroll events. Close / Esc did nothing when the reader was opened from a link; it now goes to the series (or Library).
- *PR #3 review fixes (Codex), each reproduced in the browser:* switching to full page now records the whole page as read, so opening the last page in full and pressing Next marks the chapter finished (it previously reached the end sheet with the chapter unfinished); reading keys are ignored while the Fragment screen covers the reader (the hidden reader used to keep turning); Space and Enter on a focused button or link activate it instead of turning the page (keyboard users can press "Read Chapter One").
- Dependencies: `npm audit fix` (cross-spawn advisory). Only test tooling changed; app runtime packages are unchanged. Remaining advisories (css-what, glob) are in build tooling and need breaking upgrades.

Browser QA (Chrome 430×900, exported web build, zero console errors): Sigil: page crossing frames at 0/60/140/260/600 ms (no flash), full page 2 → 3 → 4 → back to panel 1, swipe, edge taps, ←/→, End, end sheet → "Read Chapter One", Esc, Home. Pages: arrows, scrubber tap to page 7 and drag bubble to page 12, End, Fragment I and back (stays on page 14), end card "Coming soon: Chapter Two", Home. Scroll: Space / Shift+Space, scrubber to page 11, End, end card, Home to top, Esc from a direct link → series page. Not verifiable here: iOS haptics and VoiceOver; check on the next TestFlight build.

**iPhone fixes, v0.2.0 build (2026-12-01):** 148 Jest tests pass (new `zoom-test`: centering inset, touch-to-content mapping, zoom-rect clamping, exact 1× zoom-out, single/double-tap classifier). Fixes for the TestFlight report "can't enlarge panels to see the words, and can't scroll back to the top":
- *Scroll back to top (iOS):* Scroll mode passed `contentOffset` as a prop recomputed from reading progress. iOS re-applies a changed `contentOffset`, so every progress update yanked the strip back to the reading position; at the end of a chapter it pinned you to the last page. The position is now restored once, imperatively, after content layout.
- *Zoom (iOS):* Pages, Sigil View and Scroll now zoom with the native UIScrollView (`zoom-surface.ios.tsx`): pinch up to 5×, double-tap to 2.5× at the finger and back, pan anywhere including back to the top of a tall page, rubber-band edges. Sigil zoom resets on each panel and keeps tap zones in screen space; paging is locked while zoomed. Android and web keep the gesture-handler implementation.
- *Polish:* status bar hides with the reader chrome; a soft haptic tick on page turns (Pages) and page changes (Sigil), off with Reduce Motion; Pages progress now also updates for wheel, trackpad and keyboard paging on web (it previously updated only on touch momentum).

Web regression (old `main` build vs this build, Chrome 430×900): Scroll mode reaches the end, Fragment I opens, "Keep reading" returns to the strip, scrolling back to the top works on both. Reload restores the saved scroll position on this build (the old build reopened at the top). Pages: double-tap zooms, swipe is blocked while zoomed and works after zooming out, the header tracks the page. Sigil View: Next panel and right-edge tap advance across a page boundary. Zero console errors.

**Chapter One master (2026-11-27):** 141 Jest tests pass. In the browser, all 14 pages and 83 panels stepped in order in Sigil View, Fragment I triggered on reaching the last panel, and the three page-14 glyphs opened Malik Blaze, The Flame Sigil and Ayana Storm. No console errors.

**Prologue addition (2026-11-27):** 140 Jest tests pass. In the browser, all 32 Prologue panels stepped in order across 6 pages in Sigil View, with every page image loading and zero console errors.

## Browser QA (web export, Chrome, 430×900 @2x and 1366×1024)

24/24 checks pass on the sandbox build with **zero console errors**: onboarding copy, approved chapter list, no invented schedule copy, five tabs, CBZ import with ComicInfo, path-traversal archive refused, single-image import, detail page, imported pages rendering from IndexedDB, no Sigil/Echo features for imports, bookmark toggle, light theme and fit-width, bookmarks and collections in the Library, Chapter One free in Sigil View, tap advancing to panel 2, three editions at configured prices, minting disclosure, no purchase before pages exist, Vault sections, integrity-is-not-ownership notice, guest profile, persistence across reload, tablet layout.

The production build (no sandbox) passes the same checks, except that the editions button reads "Purchases open soon" as intended. The Vault shows "Signed with a development key".

Defect found and fixed during QA: the catalog reader selected a freshly built object from the store, causing an update loop (React #185). It now uses the `useAccess` hook, which selects stable store slices.

## Not executed (and why)

| Area | Reason |
|---|---|
| iOS / Android device runs | No simulator or device in this environment; requires a development build (`eas build --profile development`) |
| PDF import (`modules/echo-pdf`) | Native Swift/Kotlin; compiles only in a device build |
| Pinch-to-zoom | Needs multi-touch; double-tap zoom path and clamping are in the same component |
| VoiceOver / TalkBack | Needs devices; labels, roles, live regions and the Reduce Motion path are implemented |
| Sandbox purchase through the UI | No paid chapter has pages yet, so the buy button is correctly disabled. Ledger, refunds and restore are covered by unit tests; the reducer path by `state-test` |
| Edge function and Supabase deployment | No project exists; schema and authorization logic tested locally |

---

# Device compatibility

| Target | Status |
|---|---|
| iPhone (iOS 16.4+, SDK 58 minimum) | Expected to work; layouts are responsive and tested at phone width on web. **Unverified on device.** |
| iPad | Spreads in landscape (≥ 900 pt wide), fit modes, tablet home verified on web at 1366×1024. **Unverified on device.** |
| Android phones and tablets | Same code paths; `PdfRenderer` requires API 21+, which SDK 58 exceeds. **Unverified on device.** |
| Web (QA build) | Verified in Chrome. PDF import is unavailable on web and says so. |
| Orientation | Readers re-measure on layout; Sigil camera recomputes. Verified on web resize. |
| Offline | Bundled chapter, imports, progress and all state work offline (no network calls in the app). |

---

# Known issues and blockers

| # | Issue | Type |
|---|---|---|
| 1 | No approved masters for Chapters Two to Six. The Prologue and Chapter One are complete | Blocked on content |
| 2 | Real purchases need App Store Connect and Play Console products, IAP integration and server receipt verification | Blocked on store accounts |
| 3 | Accounts, sync and remote content need a Supabase project and keys | Blocked on backend provisioning |
| 4 | Production manifest-signing key not created (`npm run keygen`) | Owner action |
| 5 | Blockchain minting, wallets and transfers are not built (by design for v0.2) | Deferred |
| 6 | Legendary edition supply not set | Owner decision |
| 7 | PDF module and the native iOS zoom (`zoom-surface.ios.tsx`) are unverified on a device: this environment has no iPhone or simulator. Verify on the next TestFlight build | Needs device build |
| 8 | CBR (RAR) not supported: no permissively licensed, maintained pure-JS RAR decoder. `.cbr` files that are actually ZIPs import fine | Licensing |
| 9 | Ember redemption catalog is empty (no rewards offered yet) | Content |
| 10 | Light reading background darkens the reader chrome only; the rest of the app stays dark | Design follow-up |
