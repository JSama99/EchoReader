import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { deleteConnection } from '@/services/secrets';
import { isWebPlatform } from '@/services/servers';
import { useDispatch, useReader } from '@/state/store';
import { color, radius } from '@/theme/tokens';
import { Back } from '@/ui/icons';
import { Button, IconButton, Row, T } from '@/ui/kit';

/** Servers the reader has connected. Everything here is free; EchoReader never sees the library. */
export default function Servers() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const servers = useReader((s) => s.servers);
  const [confirm, setConfirm] = useState<string | null>(null);

  const remove = async (id: string) => {
    await deleteConnection(id).catch(() => {});
    dispatch({ type: 'removeServer', id });
    setConfirm(null);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: color.soot }} contentContainerStyle={{ paddingTop: insets.top, paddingBottom: insets.bottom + 32 }}>
      <View style={{ paddingHorizontal: 8 }}>
        <IconButton label="Back" onPress={() => router.back()}>
          <Back />
        </IconButton>
      </View>
      <View style={{ paddingHorizontal: 24, gap: 16 }}>
        <T v="headline" style={{ fontSize: 32, lineHeight: 36 }}>
          Servers
        </T>
        <T v="caption">Read comics from your own Komga, Kavita or any OPDS catalog. Free. Your address and password stay on this device, and EchoReader never receives them.</T>
        {isWebPlatform && (
          <View style={styles.card}>
            <T v="caption" style={{ color: color.ember }}>
              On the web, saved passwords are kept unencrypted in this browser, and your server must allow cross-origin requests. The iOS and Android apps keep them in the system keychain.
            </T>
          </View>
        )}

        {servers.length === 0 ? (
          <View style={styles.card}>
            <T v="body" style={{ color: color.bone }}>
              No servers yet.
            </T>
          </View>
        ) : (
          servers.map((s) => (
            <View key={s.id} style={styles.card}>
              <Row onPress={() => router.push({ pathname: '/servers/[id]', params: { id: s.id } })} accessibilityLabel={`Browse ${s.name}`} style={{ minHeight: 44 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T v="bodyStrong">{s.name}</T>
                  <T v="caption" style={{ fontSize: 12 }}>
                    {s.kind === 'komga' ? 'Komga' : s.kind === 'kavita' ? 'Kavita' : 'OPDS'} · {s.host}
                    {s.auth === 'basic' ? ' · signed in' : ''}
                  </T>
                </View>
              </Row>
              {confirm === s.id ? (
                <View style={{ gap: 8 }}>
                  <T v="caption">Remove this server and forget its password? Comics you already imported stay in your library.</T>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Button kind="ghost" label="Keep" height={44} style={{ flex: 1 }} onPress={() => setConfirm(null)} />
                    <Button label="Remove" height={44} style={{ flex: 1 }} onPress={() => remove(s.id)} />
                  </View>
                </View>
              ) : (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button kind="bone" label="Browse" height={44} style={{ flex: 1 }} onPress={() => router.push({ pathname: '/servers/[id]', params: { id: s.id } })} />
                  <Button kind="ghost" label="Remove" height={44} style={{ flex: 1 }} onPress={() => setConfirm(s.id)} />
                </View>
              )}
            </View>
          ))
        )}

        <Button label="Connect a server" onPress={() => router.push('/servers/add')} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 16, borderRadius: radius.md, backgroundColor: color.char, borderWidth: 1, borderColor: color.ash },
});
