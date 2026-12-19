import type { HttpFetch } from '@/domain/opds/client';

/** Browsers use their own fetch. The server must allow cross-origin requests (CORS) for this to work. */
export const http: HttpFetch = (url, init) => fetch(url, { headers: init.headers, signal: init.signal, credentials: 'omit' }) as unknown as ReturnType<HttpFetch>;
