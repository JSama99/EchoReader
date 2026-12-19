import { fetch as expoFetch } from 'expo/fetch';

import type { HttpFetch } from '@/domain/opds/client';

/**
 * The app's network adapter for OPDS. expo/fetch streams response bodies, which
 * download progress and the size cap depend on.
 */
export const http: HttpFetch = (url, init) => expoFetch(url, { headers: init.headers, signal: init.signal }) as unknown as ReturnType<HttpFetch>;
