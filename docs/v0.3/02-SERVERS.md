# v0.3 part 2: Komga, Kavita and OPDS connections

Free. Read comics from a server the reader already runs. EchoReader never
receives the server address, the password or the library: the phone talks to
the server directly.

## What a reader can do

1. **Library → Connect a server → Connect a server.** Pick Komga, Kavita or Other OPDS.
2. Enter the address (and a username and password if the server wants them) → **Test and save**. The app opens the real catalog before saving, so a wrong address or password is caught here.
3. Browse series and books, tap **Download to library**. The comic is imported by the same hardened pipeline as a file from the picker (limits, zip-bomb checks, page store), then **Open in library**.
4. Downloaded comics get automatic panels like any imported comic (part 1).

Removing a server forgets its password and address. Comics already downloaded stay.

## Supported

| Source | How |
|---|---|
| Komga | OPDS 1.2 (`/opds/v1.2/catalog`; a bare server address gets this path added) and OPDS 2.0 JSON |
| Kavita | The OPDS URL from Kavita (Settings → Account) which already contains the reader's key |
| Any OPDS server | OPDS 1.2 Atom or 2.0 JSON, with HTTP Basic auth or none |
| Files | CBZ and PDF. CBR (RAR) and EPUB are shown as "not supported yet" instead of failing silently |

Not in this slice: search, OPDS page streaming (read without downloading), OAuth/token logins, CBR/EPUB.

## Security model

The credential rules live in `src/domain/opds/url.ts` and `auth.ts` (pure, tested).

| Risk | Rule |
|---|---|
| Password sent in clear over the internet | `https://` works anywhere. Plain `http://` only for the local network: private IPv4 (10/8, 172.16/12, 192.168/16), loopback, link-local, Tailscale (100.64/10), IPv6 loopback/ULA/link-local, `.local` names and single-label names like `nas`. A public name always needs https. |
| Credentials in the address | Rejected. Username and password have their own fields. |
| A feed redirecting the app to an attacker | Every link in a feed is resolved against the feed and re-checked by the same rules; unsafe links are dropped (the entry disappears). |
| A feed stealing the password | `Authorization` is attached only when the request origin (scheme, host, port) equals the saved server's. Covers, files and links on any other origin get none. Tested. |
| Secrets in app state, backups, logs | State holds only name, kind, host:port, and `auth: none/basic`. The full address (a Kavita key lives in the path) and the password live in the iOS Keychain / Android Keystore (`expo-secure-store`, after-first-unlock, this device only). Route parameters carry a short in-memory token, never a URL. |
| Hostile feeds | Feed text ≤ 4 MB, ≤ 500 entries, capped string lengths; XML entity expansion limited by the parser. Tested with an entity bomb. |
| Hostile or huge downloads | Size cap (400 MB, same as the importer) checked from `Content-Length` and again while streaming (servers can lie or omit it); connection closed early is detected; cancel works mid-download. |
| Hung servers | 20 s feed timeout covering headers **and** body; cancel interrupts even a stalled read. Feed bodies are read as a stream and stopped at 4 MB whether or not the server sends `Content-Length`. |
| Erase everything | Also deletes every saved server secret. |

Native config (`app.json`): iOS `NSAllowsLocalNetworking` plus a plain-language
`NSLocalNetworkUsageDescription`; Android `usesCleartextTraffic` through
`expo-build-properties`. Both only *permit* local http at the OS level; the app
validator above is the real gate and still refuses http to public hosts.

### Web

The web build uses the browser's `fetch`, so the server must allow cross-origin
requests (CORS). Saved connections are in `localStorage`, **not encrypted**; the
Servers screen says so. Authenticated thumbnails are hidden on web because
browsers can't attach headers to images. The iOS and Android apps have neither
limitation.

## Code map

| File | Role |
|---|---|
| `src/domain/opds/url.ts` | address rules, link resolution, same-origin |
| `src/domain/opds/auth.ts` | Basic header, origin-scoped credentials |
| `src/domain/opds/parse.ts`, `types.ts` | OPDS 1.2 + 2.0 → one `Feed`; format detection |
| `src/domain/opds/client.ts` | feed loading and bounded downloads with injected `fetch` |
| `src/domain/opds/servers.ts` | saved-server record, dedupe key |
| `src/state/model.ts` | `servers`, `serverImports`, add/rename/remove/record actions |
| `src/services/secrets.ts` (+ `.web.ts`) | Keychain / localStorage |
| `src/services/http.ts` (+ `.web.ts`) | `expo/fetch` (streams) / browser fetch |
| `src/services/servers.ts` | download + import orchestration |
| `src/services/importer.ts` | `importDownloaded()` (CBZ, PDF) |
| `src/app/servers/*` | list, add, browse screens |

## Verification

- Unit: `__tests__/opds-test.ts` (50) and `__tests__/servers-state-test.ts` (14): address rules, hostile links, credential scoping, Komga/Kavita-style Atom, OPDS 2 JSON, entity bomb, HTTP error mapping, timeout, cancel, oversized/lying/truncated downloads, reducers, migration, stored-blob validation.
- Browser end to end (Chromium against a mock Komga-style server with CORS and Basic auth): public http refused before any request; wrong password reported; save; open sub-catalog; unsafe link hidden; CBR labelled; load more; download; "Open in library"; downloaded comic opens and panels are found on every page; saved state contains no password or address; no console errors beyond the deliberate 401.
- **Not verified here:** a real Komga or Kavita instance, iOS Keychain behaviour, and the iOS local-network permission prompt. Those need the TestFlight build. Please test with your own server and report anything unexpected.

## Known limits

Whole files are held in memory while downloading (up to 400 MB). Very large CBZ files on small phones may fail with "too large" rather than stream to disk; streaming to a file is the next improvement. Downloads can't resume.
