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

/**
 * One request scope: the caller's cancel and the timeout stay armed until the
 * body has been fully read (or reading failed), not just until headers arrive.
 * A server that sends headers and then stalls is still timed out or cancelled.
 */
type Scope = { signal: AbortSignal; aborted: Promise<never>; cancelled: () => boolean; done: () => void };

function openScope(signal: AbortSignal | undefined, timeoutMs?: number): Scope {
  const ctl = new AbortController();
  let byCaller = false;
  let fail: (e: OpdsError) => void = () => {};
  const aborted = new Promise<never>((_r, reject) => {
    fail = reject;
  });
  aborted.catch(() => {}); // only observed when raced
  const abort = (fromCaller: boolean) => {
    if (ctl.signal.aborted) return;
    byCaller = fromCaller;
    ctl.abort();
    fail(fromCaller ? new OpdsError('cancelled') : new OpdsError('unreachable', 'timed out'));
  };
  const onAbort = () => abort(true);
  signal?.addEventListener('abort', onAbort);
  if (signal?.aborted) abort(true);
  const timer = timeoutMs ? setTimeout(() => abort(false), timeoutMs) : undefined;
  return {
    signal: ctl.signal,
    aborted,
    cancelled: () => byCaller,
    done: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    },
  };
}

function mapError(e: unknown, scope: Scope): OpdsError {
  if (e instanceof OpdsError) return e;
  if (scope.cancelled()) return new OpdsError('cancelled');
  if (scope.signal.aborted) return new OpdsError('unreachable', 'timed out');
  return new OpdsError('unreachable', e instanceof Error ? e.message : String(e));
}

async function send(http: HttpFetch, url: string, headers: Record<string, string>, scope: Scope): Promise<HttpResponse> {
  const res = await Promise.race([http(url, { headers, signal: scope.signal }), scope.aborted]);
  const bad = failFor(res.status);
  if (bad) {
    await res.body?.getReader().cancel?.().catch(() => {});
    throw bad;
  }
  return res;
}

/**
 * Read a body with a hard byte cap, checked from Content-Length up front and
 * again on every chunk (servers can omit or understate it). Each read races the
 * scope's abort, so a stalled stream is interrupted at once.
 */
async function readBounded(res: HttpResponse, maxBytes: number, scope: Scope, onProgress?: (received: number, total: number) => void): Promise<Uint8Array> {
  const raw = res.headers.get('content-length');
  const declared = raw === null ? NaN : Number(raw);
  const reader = res.body?.getReader();
  if (Number.isFinite(declared) && declared > maxBytes) {
    await reader?.cancel?.().catch(() => {});
    throw new OpdsError('too-large', `${declared} bytes`);
  }
  const total = Number.isFinite(declared) ? declared : 0;

  if (!reader) {
    // No stream exposed: we can't stop mid-way, but we can still stop waiting.
    const buf = new Uint8Array(await Promise.race([res.arrayBuffer(), scope.aborted]));
    if (buf.length > maxBytes) throw new OpdsError('too-large', `${buf.length} bytes`);
    onProgress?.(buf.length, buf.length);
    return buf;
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      if (scope.signal.aborted) await scope.aborted; // throws: data arriving fast must not outrun a cancel
      const { done, value } = await Promise.race([reader.read(), scope.aborted]);
      if (done) break;
      if (!value) continue;
      received += value.length;
      if (received > maxBytes) throw new OpdsError('too-large', `${received}+ bytes`);
      chunks.push(value);
      onProgress?.(received, total);
    }
  } catch (e) {
    await reader.cancel?.().catch(() => {});
    throw e;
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

/** Fetch and parse one catalog page. The 20 s timeout and the size cap cover the body too. */
export async function loadFeed(conn: Connection, url: string, http: HttpFetch, signal?: AbortSignal): Promise<Feed> {
  const target = resolveLink(url, conn.url);
  if (!target) throw new OpdsError('blocked', url);
  const scope = openScope(signal, FEED_TIMEOUT_MS);
  let body: string;
  try {
    const res = await send(http, target, requestHeaders(conn.url, conn.creds, target), scope);
    body = new TextDecoder().decode(await readBounded(res, MAX_FEED_BYTES, scope));
  } catch (e) {
    throw mapError(e, scope);
  } finally {
    scope.done();
  }
  return parseFeed(body, target);
}

/** Open the server's root catalog: the "Test connection" step. */
export const testConnection = (conn: Connection, http: HttpFetch, signal?: AbortSignal): Promise<Feed> => loadFeed(conn, conn.url, http, signal);

/**
 * Download a file into memory, enforcing `maxBytes` both up front (from
 * Content-Length) and while streaming. Cancel interrupts even a stalled read.
 */
export async function downloadFile(
  conn: Connection,
  href: string,
  http: HttpFetch,
  opts: { maxBytes: number; onProgress?: (received: number, total: number) => void; signal?: AbortSignal },
): Promise<Uint8Array> {
  const target = resolveLink(href, conn.url);
  if (!target) throw new OpdsError('blocked', href);
  const scope = openScope(opts.signal);
  try {
    const res = await send(http, target, mediaHeaders(conn.url, conn.creds, target), scope);
    return await readBounded(res, opts.maxBytes, scope, opts.onProgress);
  } catch (e) {
    throw mapError(e, scope);
  } finally {
    scope.done();
  }
}
