# EchoReader v0.3: Habit

**Goal.** Become the app people open every day to read comics and manga, starting with the comics they already own. Strategy and market research: the Whiteboard "EchoReader: path to a staple reader".

## Decisions (J-Sama, 2026-12-18)

| Question | Decision |
|---|---|
| Readers first, or creators first? | **Readers first.** v0.3 is the reader habit; creators follow in v0.4. |
| Creator revenue split | **80 / 20** to the creator. Applies from v0.4 (no creator payouts exist before then). |
| Free or premium? | **Free now.** A premium tier may come later; when it is announced it will cost **no more than $5 per month**. What premium includes is undecided. |

Consequences for the code:

- Nothing in v0.3 is gated. No paywall, entitlement check or "Pro" label is added for imported comics, server connections, panel detection, sync or tracking. Imported comics stay outside commerce entirely (`docs/v0.2/02-COMMERCE.md`).
- Features are built so that a later premium tier is a matter of policy, not a rewrite: each is a separate module behind its own setting.
- The 80/20 split is recorded here for v0.4 and is not implemented anywhere yet.

## Scope and status

| # | Feature | Status | Notes |
|---|---|---|---|
| 1 | **Automatic panels on imported comics** (Sigil View on any comic) | **Built** (this release) | `docs/v0.3/01-PANEL-DETECTION.md` |
| 2 | **Free Komga / Kavita / OPDS connections** | **Built** (PR #5) | `docs/v0.3/02-SERVERS.md`. Browse a server's library and download into the Library. Reuses the hardened importer. |
| 3 | **Continue-reading Home Screen widget** | Planned | Needs a native iOS WidgetKit target and a shared data container; must be built and checked in Xcode on a Mac. |
| 4 | **AniList / MyAnimeList tracking** | Planned, needs you | Needs a registered OAuth client id for each service (yours to create). |
| 5 | **Free cross-device sync** | Planned, needs backend | The Supabase backend in `supabase/` is not deployed. Reading state already carries timestamps for merging (`currentAt`). |
| 6 | Flame Sigil **Chapter Two** | Awaiting master | Metadata is approved; pages have not been supplied. |

Each feature ships as its own pull request and TestFlight-checkable build.

## Principles

1. **On device by default.** Detection, importing and (later) server downloads run on the reader's phone. Nothing about a reader's own comics is uploaded.
2. **Conservative automation.** When a heuristic is unsure it does nothing, and the reader gets the plain behaviour. A wrong guess costs more than no guess.
3. **The core reader never depends on metadata.** An imported comic still declares only `standard`; Sigil View is added only after detection finds panels.
4. **Pure logic in `src/domain`, tested.** Device I/O stays in `src/services`.

## Part 1 acceptance (panel detection)

- Importing a comic never waits on detection; the reader opens immediately.
- Pages are scanned in the background, nearest the reader's page first; results persist and are never recomputed unless the algorithm version changes or the reader asks.
- Sigil View appears for a comic once a page with panels is found, and steps through panels in the comic's reading direction (right-to-left for manga).
- Pages with no confident layout read whole, exactly as before.
- The reader can turn detection off, and rescan a comic, from the reading settings.
- Verified: unit tests, a stress set built from real art (clean, JPEG-damaged, skewed, full-page), and an end-to-end browser import.
- **Not yet verified:** speed and feel on an iPhone/Android in Hermes. See "Check on device" in `01-PANEL-DETECTION.md`.
