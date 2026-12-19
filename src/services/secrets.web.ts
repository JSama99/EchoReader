import type { Connection } from '@/domain/opds/client';

import { parseConnection } from './secrets.native-shared';

/**
 * Web has no Keychain. Connections are kept in this browser's localStorage,
 * which is NOT encrypted: anyone with access to the browser profile can read
 * them. The Servers screen says so on web. Use the iOS or Android app for
 * saved passwords.
 */

const key = (id: string) => `echoreader.server.${id}`;

export async function saveConnection(id: string, conn: Connection): Promise<void> {
  localStorage.setItem(key(id), JSON.stringify(conn));
}

export async function loadConnection(id: string): Promise<Connection | null> {
  const raw = localStorage.getItem(key(id));
  return raw ? parseConnection(raw) : null;
}

export async function deleteConnection(id: string): Promise<void> {
  localStorage.removeItem(key(id));
}

export async function deleteConnections(ids: readonly string[]): Promise<void> {
  ids.forEach((id) => localStorage.removeItem(key(id)));
}
