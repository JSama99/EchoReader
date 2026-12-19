import { mediaHeaders, requestHeaders, type Credentials } from './auth';
import { parseFeed } from './parse';
import { MAX_FEED_BYTES, OpdsError, type Feed } from './types';
import { resolveLink } from './url';

/**
 * OPDS client logic with the network injected, so every failure mode (bad
 * password, huge file, dropped connection, cancel) is unit-tested without a
 * server. The app supplies `expo/fetch`; tests supply a fake.
 */

export type HttpResponse = {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
  body?: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel?(): Promise<void> } } | null;
};

export type HttpFetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<HttpResponse>;

/** A configured server: where it is and how to sign in. */
export type Connection = { url: string; creds: Credentials };

const FEED_TIMEOUT_MS = 20_000;

function failFor(status: number): OpdsError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401 || status === 403) return new OpdsError('unauthorized', String(status));
  if (status === 404 || status === 410) return new OpdsError('not-found', String(status));
  return new OpdsError('server', String(status));
}

/** Run a request, mapping thrown errors to OpdsError. `signal` is the caller's cancel. */
async function request(http: HttpFetch, url: string, headers: Record<string, string>, signal?: AbortSignal, timeoutMs?: number): Promise<HttpResponse> {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  if (signal?.aborted) ctl.abort();
  const timer = timeoutMs ? setTimeout(() => ctl.abort(), timeoutMs) : undefined;
  try {
    const res = await http(url, { headers, signal: ctl.signal });
    const bad = failFor(res.status);
    if (bad) throw bad;
    return res;
  } catch (e) {
    if (e instanceof OpdsError) throw e;
    if (signal?.aborted) throw new OpdsError('cancelled');
    throw new OpdsError('unreachable', e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Fetch and parse one catalog page. */
export async function loadFeed(conn: Connection, url: string, http: HttpFetch, signal?: AbortSignal): Promise<Feed> {
  const target = resolveLink(url, conn.url);
  if (!target) throw new OpdsError('blocked', url);
  const res = await request(http, target, requestHeaders(conn.url, conn.creds, target), signal, FEED_TIMEOUT_MS);
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_FEED_BYTES) throw new OpdsError('too-large', `${declared} bytes`);
  let body: string;
  try {
    body = await res.text();
  } catch (e) {
    if (signal?.aborted) throw new OpdsError('cancelled');
    throw new OpdsError('unreachable', e instanceof Error ? e.message : String(e));
  }
  return parseFeed(body, target);
}

/** Open the server's root catalog: the "Test connection" step. */
export const testConnection = (conn: Connection, http: HttpFetch, signal?: AbortSignal): Promise<Feed> => loadFeed(conn, conn.url, http, signal);

/**
 * Download a file into memory, enforcing `maxBytes` both up front (from
 * Content-Length) and while streaming (servers can lie or omit it).
 */
export async function downloadFile(
  conn: Connection,
  href: string,
  http: HttpFetch,
  opts: { maxBytes: number; onProgress?: (received: number, total: number) => void; signal?: AbortSignal },
): Promise<Uint8Array> {
  const target = resolveLink(href, conn.url);
  if (!target) throw new OpdsError('blocked', href);
  const res = await request(http, target, mediaHeaders(conn.url, conn.creds, target), opts.signal);

  const declaredRaw = res.headers.get('content-length');
  const declared = declaredRaw === null ? 0 : Number(declaredRaw);
  if (Number.isFinite(declared) && declared > opts.maxBytes) {
    await res.body?.getReader().cancel?.();
    throw new OpdsError('too-large', `${declared} bytes`);
  }
  const total = Number.isFinite(declared) ? declared : 0;

  const reader = res.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > opts.maxBytes) throw new OpdsError('too-large', `${buf.length} bytes`);
    opts.onProgress?.(buf.length, buf.length);
    return buf;
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      if (opts.signal?.aborted) throw new OpdsError('cancelled');
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      received += value.length;
      if (received > opts.maxBytes) throw new OpdsError('too-large', `${received}+ bytes`);
      chunks.push(value);
      opts.onProgress?.(received, total);
    }
  } catch (e) {
    await reader.cancel?.().catch(() => {});
    if (e instanceof OpdsError) throw e;
    if (opts.signal?.aborted) throw new OpdsError('cancelled');
    throw new OpdsError('unreachable', e instanceof Error ? e.message : String(e));
  }
  if (total && received < total) throw new OpdsError('unreachable', `connection closed after ${received} of ${total} bytes`);
  const out = new Uint8Array(received);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
