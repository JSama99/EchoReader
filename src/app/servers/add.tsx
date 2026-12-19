import * as Crypto from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Credentials } from '@/domain/opds/auth';
import { testConnection, type Connection } from '@/domain/opds/client';
import { newServerRecord, SERVER_KINDS, withDefaultPath, type ServerKind } from '@/domain/opds/servers';
import { OPDS_ERROR_TEXT, OpdsError } from '@/domain/opds/types';
import { checkServerUrl } from '@/domain/opds/url';
import { saveConnection } from '@/services/secrets';
import { http } from '@/services/servers';
import { useDispatch } from '@/state/store';
import { color, font, radius } from '@/theme/tokens';
import { Back } from '@/ui/icons';
import { Button, IconButton, Segmented, T } from '@/ui/kit';

/** Add a server: check the address, test the sign-in against the real catalog, then save. */
export default function AddServer() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const [kind, setKind] = useState<ServerKind>('komga');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const meta = SERVER_KINDS.find((k) => k.kind === kind)!;

  const submit = async () => {
    setError(null);
    const checked = checkServerUrl(address);
    if (!checked.ok) return setError(checked.reason);
    const url = withDefaultPath(kind, checked.url);
    const useAuth = username.trim().length > 0 || password.length > 0;
    if (useAuth && !username.trim()) return setError('Enter the username too, or clear the password.');
    const creds: Credentials = useAuth ? { kind: 'basic', username: username.trim(), password } : { kind: 'none' };
    const conn: Connection = { url, creds };

    setBusy(true);
    ctl.current = new AbortController();
    try {
      const feed = await testConnection(conn, http, ctl.current.signal);
      const id = Crypto.randomUUID();
      await saveConnection(id, conn);
      dispatch({ type: 'addServer', server: newServerRecord({ id, name: name || feed.title, kind, url, auth: creds.kind, now: Date.now() }) });
      router.replace({ pathname: '/servers/[id]', params: { id } });
    } catch (e) {
      setError(e instanceof OpdsError ? OPDS_ERROR_TEXT[e.code] : 'Couldn’t save that server on this device.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: color.soot }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top, paddingBottom: insets.bottom + 32 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingHorizontal: 8 }}>
          <IconButton label="Back" onPress={() => router.back()}>
            <Back />
          </IconButton>
        </View>
        <View style={{ paddingHorizontal: 24, gap: 14 }}>
          <T v="headline" style={{ fontSize: 32, lineHeight: 36 }}>
            Connect a server
          </T>
          <Segmented options={SERVER_KINDS.map((k) => ({ key: k.kind, label: k.label }))} value={kind} onChange={setKind} />
          <T v="caption">{meta.hint}</T>

          <T v="label">Address</T>
          <TextInput
            value={address}
            onChangeText={setAddress}
            placeholder={meta.example}
            placeholderTextColor={color.smoke}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={styles.input}
            accessibilityLabel="Server address"
          />
          <T v="caption" style={{ fontSize: 12 }}>
            Servers on your home network can use http://. Anything on the internet needs https:// so your password is encrypted.
          </T>

          <T v="label">Name (optional)</T>
          <TextInput value={name} onChangeText={setName} placeholder="Home server" placeholderTextColor={color.smoke} style={styles.input} maxLength={60} accessibilityLabel="Server name" />

          <T v="label">Sign in (leave blank if none)</T>
          <TextInput value={username} onChangeText={setUsername} placeholder="Username or email" placeholderTextColor={color.smoke} autoCapitalize="none" autoCorrect={false} style={styles.input} accessibilityLabel="Username" />
          <TextInput value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor={color.smoke} secureTextEntry autoCapitalize="none" autoCorrect={false} style={styles.input} accessibilityLabel="Password" />
          {kind === 'kavita' && (
            <T v="caption" style={{ fontSize: 12 }}>
              Kavita’s OPDS address already includes your key, so a username and password usually aren’t needed.
            </T>
          )}

          {error && (
            <View style={styles.error} accessibilityLiveRegion="polite">
              <T v="body" style={{ color: color.ember }}>
                {error}
              </T>
            </View>
          )}
          <Button label={busy ? 'Testing connection…' : 'Test and save'} disabled={busy} onPress={submit} />
          {busy && <Button kind="ghost" label="Cancel" onPress={() => ctl.current?.abort()} />}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  input: { height: 48, paddingHorizontal: 14, borderRadius: radius.md, backgroundColor: color.char, color: color.bone, fontFamily: font.ui, borderWidth: 1, borderColor: color.ash },
  error: { padding: 14, borderRadius: radius.md, backgroundColor: color.char, borderWidth: 1, borderColor: color.ember },
});
