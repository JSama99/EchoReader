import * as SecureStore from 'expo-secure-store';

import type { Connection } from '@/domain/opds/client';

import { parseConnection } from './secrets.native-shared';

/**
 * Server addresses and passwords. On iOS and Android they go in the system
 * Keychain / Keystore via expo-secure-store, readable only on this device after
 * first unlock, and excluded from backups. App state holds only a display name
 * and host, never these.
 */

const key = (id: string) => `echoreader.server.${id}`;
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export async function saveConnection(id: string, conn: Connection): Promise<void> {
  await SecureStore.setItemAsync(key(id), JSON.stringify(conn), OPTIONS);
}

export async function loadConnection(id: string): Promise<Connection | null> {
  const raw = await SecureStore.getItemAsync(key(id), OPTIONS);
  return raw ? parseConnection(raw) : null;
}

export async function deleteConnection(id: string): Promise<void> {
  await SecureStore.deleteItemAsync(key(id), OPTIONS);
}

/** Erase every saved server secret (Profile → Erase everything). */
export async function deleteConnections(ids: readonly string[]): Promise<void> {
  await Promise.all(ids.map((id) => deleteConnection(id).catch(() => {})));
}
