import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { mediaHeaders } from '@/domain/opds/auth';
import { loadFeed, type Connection } from '@/domain/opds/client';
import { canImport } from '@/domain/opds/parse';
import { serverKey } from '@/domain/opds/servers';
import { OPDS_ERROR_TEXT, OpdsError, type Feed, type FeedEntry } from '@/domain/opds/types';
import { connectionFor, http, importEntry, isWebPlatform, recallTarget, rememberTarget } from '@/services/servers';
import { useDispatch, useReader } from '@/state/store';
import { color, radius } from '@/theme/tokens';
import { Back } from '@/ui/icons';
import { Button, IconButton, ProgressBar, Row, T } from '@/ui/kit';

/** Browse one catalog page of a connected server; open sub-catalogs, download books into the library. */
export default function Browse() {
  const { id, t } = useLocalSearchParams<{ id: string; t?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const server = useReader((s) => s.servers.find((x) => x.id === id));
  const imports = useReader((s) => s.serverImports);
  const library = useReader((s) => s.library);

  const [conn, setConn] = useState<Connection | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [entries, setEntries] = useState<FeedEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [job, setJob] = useState<{ entryId: string; stage: 'downloading' | 'importing'; fraction: number } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const abort = useRef<AbortController | null>(null);

  const start = recallTarget(t);

  const load = useCallback(
    async (c: Connection, url: string, append: boolean) => {
      abort.current?.abort();
      const ctl = new AbortController();
      abort.current = ctl;
      setLoading(true);
      setError(null);
      try {
        const f = await loadFeed(c, url, http, ctl.signal);
        setFeed(f);
        setEntries((prev) => (append ? [...prev, ...f.entries] : f.entries));
      } catch (e) {
        if (e instanceof OpdsError && e.code === 'cancelled') return;
        setError(e instanceof OpdsError ? OPDS_ERROR_TEXT[e.code] : 'Couldn’t load that page.');
      } finally {
        if (abort.current === ctl) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    let live = true;
    (async () => {
      const c = await connectionFor(id);
      if (!live) return;
      if (!c) {
        setLoading(false);
        setError('This server’s saved sign-in is missing on this device. Remove it and connect again.');
        return;
      }
      setConn(c);
      void load(c, start ?? c.url, false);
    })();
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, [id, start, load]);

  const imageSource = (url: string | undefined) => (url && conn && !(isWebPlatform && conn.creds.kind === 'basic') ? { uri: url, headers: mediaHeaders(conn.url, conn.creds, url) } : undefined);

  const download = async (entry: FeedEntry) => {
    if (!conn || job) return;
    setNotes((n) => ({ ...n, [entry.id]: '' }));
    const ctl = new AbortController();
    abort.current = ctl;
    setJob({ entryId: entry.id, stage: 'downloading', fraction: 0 });
    const r = await importEntry(conn, entry, { signal: ctl.signal, onStage: (stage, fraction) => setJob({ entryId: entry.id, stage, fraction }) });
    setJob(null);
    if (r.status === 'imported') {
      dispatch({ type: 'addPublication', publication: r.publication });
      dispatch({ type: 'recordServerImport', serverId: id, entryId: entry.id, publicationId: r.publication.id });
    } else if (r.status === 'failed') {
      setNotes((n) => ({ ...n, [entry.id]: r.message }));
    }
  };

  if (!server) {
    return (
      <View style={{ flex: 1, backgroundColor: color.soot, paddingTop: insets.top + 24, paddingHorizontal: 24, gap: 16 }}>
        <T v="body">That server isn’t connected any more.</T>
        <Button label="Back to servers" onPress={() => router.replace('/servers')} />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: color.soot }} contentContainerStyle={{ paddingTop: insets.top, paddingBottom: insets.bottom + 40 }}>
      <View style={{ paddingHorizontal: 8 }}>
        <IconButton label="Back" onPress={() => router.back()}>
          <Back />
        </IconButton>
      </View>
      <View style={{ paddingHorizontal: 24, gap: 12 }}>
        <T v="kicker">{server.name}</T>
        <T v="headline" style={{ fontSize: 28, lineHeight: 32 }} accessibilityRole="header">
          {feed?.title ?? 'Loading…'}
        </T>

        {error && (
          <View style={styles.error} accessibilityLiveRegion="polite">
            <T v="body" style={{ color: color.ember }}>
              {error}
            </T>
            {conn && <Button kind="ghost" label="Try again" height={44} onPress={() => load(conn, start ?? conn.url, false)} />}
          </View>
        )}

        {!loading && !error && entries.length === 0 && <T v="caption">Nothing here.</T>}

        {entries.map((e) => {
          const pubId = imports[serverKey(id, e.id)];
          const inLibrary = pubId ? library.some((p) => p.id === pubId) : false;
          const working = job?.entryId === e.id;
          const thumb = imageSource(e.thumbnail ?? e.cover);
          if (e.navigate) {
            return (
              <Row key={e.id} onPress={() => router.push({ pathname: '/servers/[id]', params: { id, t: rememberTarget(e.navigate!) } })} accessibilityLabel={`Open ${e.title}`} style={styles.row}>
                {thumb && <Image source={thumb} style={styles.thumb} contentFit="cover" accessibilityLabel="" />}
                <View style={{ flex: 1, gap: 2 }}>
                  <T v="bodyStrong" numberOfLines={2}>
                    {e.title}
                  </T>
                  {!!e.summary && (
                    <T v="caption" numberOfLines={2} style={{ fontSize: 12 }}>
                      {e.summary}
                    </T>
                  )}
                </View>
              </Row>
            );
          }
          return (
            <View key={e.id} style={styles.card}>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                {thumb && <Image source={thumb} style={styles.thumb} contentFit="cover" accessibilityLabel="" />}
                <View style={{ flex: 1, gap: 2 }}>
                  <T v="bodyStrong" numberOfLines={2}>
                    {e.title}
                  </T>
                  <T v="caption" style={{ fontSize: 12 }} numberOfLines={1}>
                    {[e.authors.join(', '), e.pageCount ? `${e.pageCount} pages` : '', e.acquisitions[0]?.format.toUpperCase()].filter(Boolean).join(' · ')}
                  </T>
                </View>
              </View>
              {working ? (
                <View style={{ gap: 6 }} accessibilityLiveRegion="polite">
                  <ProgressBar value={job!.fraction} />
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <T v="caption">{job!.stage === 'downloading' ? 'Downloading…' : 'Adding to your library…'}</T>
                    {job!.stage === 'downloading' && <Button kind="ghost" label="Cancel" height={36} onPress={() => abort.current?.abort()} />}
                  </View>
                </View>
              ) : inLibrary ? (
                <Button kind="bone" label="Open in library" height={44} onPress={() => router.push(`/publication/${pubId}`)} />
              ) : canImport(e) ? (
                <Button label="Download to library" height={44} disabled={!!job} onPress={() => download(e)} />
              ) : (
                <T v="caption">{e.acquisitions[0]?.format === 'cbr' ? 'CBR (RAR) files can’t be opened yet.' : e.acquisitions[0]?.format === 'epub' ? 'EPUB isn’t supported yet.' : 'No supported file.'}</T>
              )}
              {!!notes[e.id] && (
                <T v="caption" style={{ color: color.ember }} accessibilityLiveRegion="polite">
                  {notes[e.id]}
                </T>
              )}
            </View>
          );
        })}

        {loading && <T v="caption">Loading…</T>}
        {feed?.next && !loading && conn && <Button kind="ghost" label="Load more" onPress={() => load(conn, feed.next!, true)} />}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 12, minHeight: 64, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.ash },
  card: { gap: 12, padding: 14, borderRadius: radius.md, backgroundColor: color.char, borderWidth: 1, borderColor: color.ash },
  thumb: { width: 56, height: 80, borderRadius: radius.sm ?? 6, backgroundColor: color.ash },
  error: { gap: 10, padding: 14, borderRadius: radius.md, backgroundColor: color.char, borderWidth: 1, borderColor: color.ember },
});
