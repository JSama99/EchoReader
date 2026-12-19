import type { Connection } from '@/domain/opds/client';

/** Validate a stored connection blob (shared by native and web storage). */
export function parseConnection(raw: string): Connection | null {
  try {
    const v = JSON.parse(raw) as { url?: unknown; creds?: { kind?: string; username?: unknown; password?: unknown } };
    if (typeof v.url !== 'string' || !v.creds) return null;
    if (v.creds.kind === 'none') return { url: v.url, creds: { kind: 'none' } };
    if (v.creds.kind === 'basic' && typeof v.creds.username === 'string' && typeof v.creds.password === 'string') {
      return { url: v.url, creds: { kind: 'basic', username: v.creds.username, password: v.creds.password } };
    }
  } catch {
    // fall through
  }
  return null;
}
