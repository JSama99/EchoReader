import { displayHost } from './url';

/**
 * A saved server. This is all that lives in app state: the address (which can
 * contain a Kavita API key) and the password are kept in secure storage and
 * looked up by `id`, so they never appear in saved state, backups or logs.
 */
export type ServerKind = 'komga' | 'kavita' | 'opds';

export type ServerRecord = {
  id: string;
  name: string;
  kind: ServerKind;
  /** Host and port only, for display. */
  host: string;
  auth: 'none' | 'basic';
  addedAt: number;
};

export const SERVER_KINDS: readonly { kind: ServerKind; label: string; hint: string; example: string }[] = [
  { kind: 'komga', label: 'Komga', hint: 'Address of your Komga server', example: 'http://192.168.1.20:25600/opds/v1.2/catalog' },
  { kind: 'kavita', label: 'Kavita', hint: 'Your OPDS URL from Kavita (Settings → Account)', example: 'http://192.168.1.20:5000/api/opds/<your-key>' },
  { kind: 'opds', label: 'Other OPDS', hint: 'Any OPDS catalog address', example: 'https://example.com/opds' },
];

/** Default catalog path appended when the reader gives only a Komga server address. */
export function withDefaultPath(kind: ServerKind, url: string): string {
  if (kind !== 'komga') return url;
  const path = new URL(url).pathname.replace(/\/+$/, '');
  return path === '' ? `${url.replace(/\/+$/, '')}/opds/v1.2/catalog` : url;
}

export const serverKey = (serverId: string, entryId: string): string => `${serverId}|${entryId}`;

export function isServerRecord(v: unknown): v is ServerRecord {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    typeof s.name === 'string' &&
    (s.kind === 'komga' || s.kind === 'kavita' || s.kind === 'opds') &&
    typeof s.host === 'string' &&
    (s.auth === 'none' || s.auth === 'basic') &&
    typeof s.addedAt === 'number'
  );
}

export function newServerRecord(input: { id: string; name: string; kind: ServerKind; url: string; auth: 'none' | 'basic'; now: number }): ServerRecord {
  const host = displayHost(input.url);
  return { id: input.id, name: input.name.trim().slice(0, 60) || host, kind: input.kind, host, auth: input.auth, addedAt: input.now };
}
