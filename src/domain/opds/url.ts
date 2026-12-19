/**
 * Server address rules for Komga / Kavita / OPDS connections.
 *
 * Two promises this module keeps for the reader:
 *   1. Traffic that carries a password is encrypted, or stays on their own network.
 *      https works anywhere. Plain http works only for a server on the local
 *      network (the usual home Komga/Kavita), never for a public host.
 *   2. A feed can never send the reader's credentials somewhere else. Links inside
 *      a feed are followed only if they pass the same rules, and credentials go
 *      only to the origin the reader configured.
 *
 * Pure: no network, no platform APIs beyond the standard URL class.
 */

export type UrlCheck = { ok: true; url: string; secure: boolean } | { ok: false; reason: string };

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Private, loopback, link-local or CGNAT (Tailscale) IPv4. */
function privateIPv4(host: string): boolean {
  const m = IPV4.exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/** Loopback, unique-local (fc00::/7) or link-local (fe80::/10) IPv6, given without brackets. */
function privateIPv6(host: string): boolean {
  const h = host.toLowerCase();
  return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
}

/**
 * Hosts where plain http is acceptable: the same set the operating systems allow
 * for local networking (private IP addresses, `.local`, and single-label names
 * like `nas`). A public name such as `comics.example.com` always needs https.
 */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return false;
  if (host.includes(':')) return privateIPv6(host);
  if (IPV4.test(host)) return privateIPv4(host);
  return host === 'localhost' || host.endsWith('.local') || !host.includes('.');
}

function parse(input: string): URL | null {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}

function judge(u: URL): UrlCheck {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'Use an http:// or https:// address.' };
  if (!u.hostname) return { ok: false, reason: 'That address has no server name.' };
  if (u.username || u.password) return { ok: false, reason: 'Put the username and password in their own fields, not in the address.' };
  if (u.protocol === 'http:' && !isLocalHost(u.hostname)) {
    return { ok: false, reason: 'This server isn’t on your local network, so it needs https:// to keep your password safe.' };
  }
  u.hash = '';
  // Keep the path exactly, trailing slash included: for a catalog at `/opds/`
  // a relative link `books` must resolve to `/opds/books`, not `/books`. Only a
  // bare root slash is dropped (it changes nothing about resolution).
  const text = u.toString();
  return { ok: true, url: u.pathname === '/' && !u.search ? text.slice(0, -1) : text, secure: u.protocol === 'https:' };
}

/**
 * Check and normalise an address a reader typed. Without a scheme, a local host
 * is tried over http (home servers rarely have certificates) and anything else
 * over https.
 */
export function checkServerUrl(input: string): UrlCheck {
  const text = input.trim();
  if (!text) return { ok: false, reason: 'Enter the server address.' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const u = parse(text);
    return u ? judge(u) : { ok: false, reason: 'That doesn’t look like an address.' };
  }
  const guess = parse(`https://${text}`);
  if (!guess || !guess.hostname) return { ok: false, reason: 'That doesn’t look like an address.' };
  return judge(isLocalHost(guess.hostname) ? (parse(`http://${text}`) ?? guess) : guess);
}

/**
 * Resolve a link found inside a feed against the page it came from and apply the
 * same transport rules. Returns null for anything unsafe or malformed, so
 * callers simply skip the link.
 */
export function resolveLink(href: string, base: string): string | null {
  if (!href || href.length > 4096) return null;
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (!judge(u).ok) return null;
  return u.toString();
}

export function sameOrigin(a: string, b: string): boolean {
  const x = parse(a);
  const y = parse(b);
  return !!x && !!y && x.origin === y.origin;
}

/** Host and port for display (never the path: Kavita puts its API key there). */
export function displayHost(url: string): string {
  const u = parse(url);
  return u ? u.host : '';
}
