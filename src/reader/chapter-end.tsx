import { useRouter } from 'expo-router';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { getChapter } from '@/content/catalog';
import { has } from '@/domain/capabilities';
import { canOpen } from '@/domain/commerce/access';
import { chapterName } from '@/domain/library';
import { upNext } from '@/domain/up-next';
import type { Capability, Chapter, Series } from '@/domain/types';
import { accessOf, useFragments, useNow } from '@/state/derived';
import { useReader } from '@/state/store';
import { color, radius } from '@/theme/tokens';
import { Button, Diamonds, T } from '@/ui/kit';

/**
 * Shown when a reader finishes a chapter: what they finished, the fragments
 * they hold (series with Fragments), and what comes next: read it, unlock it,
 * or a "coming soon" note. Scroll mode shows it at the foot of the strip, Pages
 * as a final page, Sigil View as a sheet after the last panel.
 */
export function ChapterEnd({
  chapter,
  series,
  caps,
  local,
  onClose,
  style,
}: {
  chapter: Chapter;
  series: Series;
  caps: readonly Capability[];
  /** An imported comic: no series to continue, close back to the Library. */
  local?: boolean;
  onClose: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const router = useRouter();
  const now = useNow(60_000);
  const state = useReader((s) => s);
  const fragments = useFragments(series.id);

  const next = local
    ? ({ kind: 'none' } as const)
    : upNext(series.chapterIds, chapter.id, (id) => {
        const c = getChapter(id);
        return c ? { pageCount: c.pages.length, canOpen: canOpen(accessOf(state, id, now), c.pages.length) } : undefined;
      });
  const nextChapter = next.kind === 'none' ? undefined : getChapter(next.chapterId);

  return (
    <View style={[styles.card, style]} accessibilityLabel={`${chapterName(chapter)} complete`}>
      <T v="kicker">{local ? 'The end' : 'Chapter complete'}</T>
      <T v="headline" style={styles.title}>
        {local ? chapter.title : chapterName(chapter)}
      </T>

      {has(caps, 'fragments') && fragments.total > 0 && (
        <View style={styles.fragments}>
          <Diamonds count={fragments.count} total={fragments.total} size={10} />
          <T v="mono" style={{ color: color.glyph }}>
            {fragments.count}/{fragments.total} FRAGMENTS
          </T>
        </View>
      )}

      {nextChapter && next.kind !== 'none' && (
        <View style={styles.next}>
          <T v="mono" style={{ color: color.smoke }}>
            {next.kind === 'soon' ? 'UP NEXT · COMING SOON' : 'UP NEXT'}
          </T>
          <T v="title">{chapterName(nextChapter)}</T>
          {next.kind === 'soon' && <T v="caption">The pages for this chapter haven’t been released yet.</T>}
        </View>
      )}

      {nextChapter && next.kind === 'read' && (
        <Button label={`Read ${nextChapter.label ?? nextChapter.title}`} onPress={() => router.replace(`/read/${nextChapter.id}`)} />
      )}
      {nextChapter && next.kind === 'editions' && (
        <Button label={`Unlock ${nextChapter.label ?? nextChapter.title}`} onPress={() => router.replace(`/editions/${nextChapter.id}`)} />
      )}
      {nextChapter && next.kind === 'soon' && (
        <Button
          kind="ghost"
          label={`See ${nextChapter.label ?? nextChapter.title}`}
          onPress={() => router.replace(`/editions/${nextChapter.id}`)}
        />
      )}
      <Button kind="ghost" label={local ? 'Back to Library' : `Back to ${series.title}`} onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 14,
    padding: 24,
    borderRadius: radius.lg,
    backgroundColor: color.char,
    borderWidth: 1,
    borderColor: color.ash,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  title: { color: color.bone },
  fragments: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  next: { gap: 4, paddingTop: 6, borderTopWidth: 1, borderTopColor: color.ash, marginTop: 2 },
});
