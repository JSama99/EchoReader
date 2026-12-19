import { sameOrigin } from './url';

/** How a reader signs in to a server. Secrets live in secure storage, never in app state. */
export type Credentials = { kind: 'none' } | { kind: 'basic'; username: string; password: string };

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}

/** `Authorization` value for HTTP Basic (RFC 7617), UTF-8 encoded. */
export function basicAuthorization(username: string, password: string): string {
  return `Basic ${bytesToBase64(new TextEncoder().encode(`${username}:${password}`))}`;
}

/**
 * Headers for a request to `url`. Credentials are attached only when the request
 * goes to the origin the reader configured; a feed that links elsewhere gets
 * none of them.
 */
export function requestHeaders(serverUrl: string, creds: Credentials, url: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/atom+xml, application/opds+json, application/json;q=0.9, application/xml;q=0.8, */*;q=0.5',
  };
  if (creds.kind === 'basic' && sameOrigin(serverUrl, url)) headers.Authorization = basicAuthorization(creds.username, creds.password);
  return headers;
}

/** Headers for an image or file request (no Accept negotiation). */
export function mediaHeaders(serverUrl: string, creds: Credentials, url: string): Record<string, string> {
  const { Accept: _accept, ...rest } = requestHeaders(serverUrl, creds, url);
  return rest;
}
