import { Platform } from 'react-native';

import { DEFAULT_LIMITS } from '@/domain/import/limits';
import type { LocalPublication } from '@/domain/library';
import { downloadFile, type Connection } from '@/domain/opds/client';
import { preferredAcquisition } from '@/domain/opds/parse';
import { OPDS_ERROR_TEXT, OpdsError, type FeedEntry } from '@/domain/opds/types';

import { http } from './http';
import { importDownloaded } from './importer';
import { loadConnection } from './secrets';

/** Server connections: fetch a book from a catalog and import it like any other file. */

export const isWebPlatform = Platform.OS === 'web';

export { http };

export async function connectionFor(serverId: string): Promise<Connection | null> {
  try {
    return await loadConnection(serverId);
  } catch {
    return null;
  }
}

/**
 * Catalog links can contain a Kavita API key, so they never go in route
 * parameters (which show in web history). Screens pass a short token instead;
 * it only lives in memory, and an unknown token falls back to the server root.
 */
const targets = new Map<string, string>();
let counter = 0;

export function rememberTarget(url: string): string {
  const token = `t${++counter}`;
  targets.set(token, url);
  if (targets.size > 200) targets.delete(targets.keys().next().value as string);
  return token;
}

export const recallTarget = (token: string | undefined): string | undefined => (token ? targets.get(token) : undefined);

export type ImportFromServer =
  | { status: 'imported'; publication: LocalPublication }
  | { status: 'failed'; message: string }
  | { status: 'cancelled' };

/** Download an entry's best file and import it. Reports 0–1 progress for the download, then the import. */
export async function importEntry(
  conn: Connection,
  entry: FeedEntry,
  opts: { signal?: AbortSignal; onStage: (stage: 'downloading' | 'importing', fraction: number) => void },
): Promise<ImportFromServer> {
  const acq = preferredAcquisition(entry.acquisitions);
  if (!acq) {
    const only = entry.acquisitions[0]?.format;
    return { status: 'failed', message: only === 'cbr' ? 'This is a CBR (RAR) file. EchoReader can’t open those yet; CBZ and PDF work.' : only === 'epub' ? 'This is an EPUB. EchoReader reads comics (CBZ, PDF) for now.' : 'This item has no file EchoReader can open.' };
  }
  try {
    const bytes = await downloadFile(conn, acq.href, http, {
      maxBytes: DEFAULT_LIMITS.maxFileBytes,
      signal: opts.signal,
      onProgress: (got, total) => opts.onStage('downloading', total ? got / total : 0),
    });
    opts.onStage('importing', 0);
    const name = `${entry.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'comic'}.${acq.format === 'pdf' ? 'pdf' : 'cbz'}`;
    const r = await importDownloaded({ name, bytes }, (done, total) => opts.onStage('importing', total ? done / total : 0));
    if (r.status !== 'imported') return { status: 'failed', message: r.status === 'failed' ? r.message : 'Cancelled.' };
    const pub = r.outcome.publication;
    return { status: 'imported', publication: { ...pub, title: entry.title.slice(0, 120), author: entry.authors[0] ?? pub.author } };
  } catch (e) {
    if (e instanceof OpdsError) return e.code === 'cancelled' ? { status: 'cancelled' } : { status: 'failed', message: OPDS_ERROR_TEXT[e.code] };
    return { status: 'failed', message: 'Something went wrong downloading that file.' };
  }
}
