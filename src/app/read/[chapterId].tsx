import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fragments, getChapter, getSeries } from '@/content/catalog';
import { has, modesFor, supportedMode } from '@/domain/capabilities';
import { canOpen, canReadFully, readablePageCount } from '@/domain/commerce/access';
import { newlyFound } from '@/domain/fragments';
import { capabilitiesForLocal, chapterFromLocal, isLocalKey, localIdOf, chapterName, scanStatus, type ScanProgress } from '@/domain/library';
import { resolveMode } from '@/domain/reading-mode';
import { keyAction, type NavAction } from '@/domain/reader-nav';
import { chapterProgress, sigilStep, type Step } from '@/domain/sigil';
import type { Capability, Chapter, GlyphHotspot, ReadingDirection, ReadingMode, Series } from '@/domain/types';
import { ChapterEnd } from '@/reader/chapter-end';
import type { ReaderNav } from '@/reader/nav';
import { Scrubber } from '@/reader/scrubber';
import { EchoCard, PowSheet, SettingsSheet } from '@/reader/sheets';
import { PagesReader } from '@/reader/pages-reader';
import { ScrollReader } from '@/reader/scroll-reader';
import { SigilReader } from '@/reader/sigil-reader';
import { track } from '@/services/analytics';
import { releasePages, resolvePages } from '@/services/page-store';
import { furthestOf, useAccess, useCatalogVersion, useNow } from '@/state/derived';
import { usePanelScan } from '@/state/panel-scan';
import { useDispatch, useReader } from '@/state/store';
import { color, radius } from '@/theme/tokens';
import { Back, Bookmark, Settings } from '@/ui/icons';
import { Button, IconButton, T } from '@/ui/kit';
import { PowSeal, useVerification } from '@/ui/pow-seal';

const PAPER = '#F4F1EA';

export default function Reader() {
  const { chapterId = '' } = useLocalSearchParams<{ chapterId?: string }>();
  const id = decodeURIComponent(chapterId);
  const local = isLocalKey(id);
  useCatalogVersion();
  const state = useReader((s) => s);
  const pub = local ? state.library.find((p) => p.id === localIdOf(id)) : undefined;
  const [uris, setUris] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    if (!pub) return;
    let alive = true;
    resolvePages(pub).then((u) => alive && setUris(u));
    return () => {
      alive = false;
      releasePages(pub);
    };
    // Re-resolve only when the comic itself changes, not on metadata edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pub?.id]);

  // Find panels in the background so Sigil View can work on the reader's own comics.
  const srcs = pub && uris ? pub.pages.map((p) => uris[p.file]) : [];
  const scan = usePanelScan(pub?.id, srcs, state.current[id]?.page ?? 0);

  if (local) {
    if (!pub) return <Redirect href="/library" />;
    if (!uris) return <View style={{ flex: 1, backgroundColor: color.black }} />;
    const chapter = chapterFromLocal(pub, (f) => uris[f]);
    const series: Series = {
      id: chapter.seriesId,
      publisherId: 'local',
      title: pub.title,
      tagline: '',
      direction: pub.direction,
      defaultMode: 'pages',
      capabilities: capabilitiesForLocal(pub, state.autoPanels),
      chapterIds: [chapter.id],
      status: 'live',
    };
    return (
      <ReaderView
        chapter={chapter}
        series={series}
        direction={pub.direction}
        caps={series.capabilities}
        readable={chapter.pages.length}
        full
        format={pub.format}
        local
        scan={scan}
      />
    );
  }

  return <CatalogReader id={id} />;
}

function CatalogReader({ id }: { id: string }) {
  const now = useNow(30_000);
  const access = useAccess(id, now)!;
  const chapter = getChapter(id);
  const series = chapter ? getSeries(chapter.seriesId) : undefined;
  if (!chapter || !series) return <Redirect href="/" />;
  if (chapter.pages.length === 0 || !canOpen(access, chapter.pages.length)) return <Redirect href={`/editions/${chapter.id}`} />;
  return (
    <ReaderView
      chapter={chapter}
      series={series}
      direction={series.direction}
      caps={series.capabilities}
      readable={readablePageCount(access, chapter.pages.length)}
      full={canReadFully(access)}
    />
  );
}

function ReaderView({
  chapter,
  series,
  direction,
  caps,
  readable,
  full,
  format,
  local = false,
  scan,
}: {
  chapter: Chapter;
  series: Series;
  direction: ReadingDirection;
  caps: readonly Capability[];
  readable: number;
  full: boolean;
  format?: string;
  local?: boolean;
  /** Automatic panel detection progress (imported comics only). */
  scan?: ScanProgress;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dispatch = useDispatch();
  const state = useReader((s) => s);
  const systemReduce = useReducedMotion();
  const key = chapter.seriesId;
  const verify = useVerification(has(caps, 'verification') ? chapter.id : undefined);

  const saved = state.current[key];
  const [step, setStep] = useState<Step>(() => {
    if (saved && saved.chapter === chapter.number && saved.page < readable) return { page: saved.page, panel: saved.panel };
    return { page: 0, panel: 0 };
  });
  const [chrome, setChrome] = useState(true);
  const [settings, setSettings] = useState(false);
  const [echo, setEcho] = useState<GlyphHotspot | null>(null);
  const [powOpen, setPowOpen] = useState(false);
  const [fullPage, setFullPage] = useState(false);
  const [previewEnded, setPreviewEnded] = useState(false);
  // Sigil View's end sheet (Scroll and Pages show the end card inline).
  const [ended, setEnded] = useState(false);
  const powShown = useRef(false);
  const nav = useRef<ReaderNav>(null);

  const modes = modesFor(caps);
  const mode = supportedMode(resolveMode(series, state.seriesModes, state.globalMode), caps);
  const remember = series.id in state.seriesModes;
  const reduceMotion = state.motion === 'reduce' || (state.motion === 'system' && systemReduce);
  const background = state.readerTheme === 'light' ? PAPER : color.black;
  const showEcho = has(caps, 'echo') && state.echoEnabled;
  const showPins = has(caps, 'cypher');

  useEffect(() => {
    if (verify?.status === 'mismatch' && !powShown.current) {
      powShown.current = true;
      setPowOpen(true);
    }
  }, [verify]);

  useEffect(() => {
    dispatch({ type: 'opened', key, chapterId: chapter.id, now: Date.now() });
    track(format ? { name: 'local_read_start', format } : { name: 'chapter_start', publicationId: chapter.id, mode });
    const t0 = Date.now();
    return () => track({ name: 'reading_session', publicationId: chapter.id, seconds: (Date.now() - t0) / 1000, mode });
    // Once per opening of this chapter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter.id]);

  const pages = chapter.pages.slice(0, readable);
  const furthest = furthestOf(state, key);
  const page = pages[step.page];
  const progress = chapterProgress(chapter.pages, step);
  const bookmarked = state.bookmarks.some((b) => b.chapterId === chapter.id && b.page === step.page);

  const report = (s: Step) => {
    setStep(s);
    const before = furthestOf(state, key);
    const position = { chapter: chapter.number, page: s.page, panel: s.panel };
    dispatch({ type: 'advance', seriesId: key, position, now: Date.now() });

    const last = pages.length - 1;
    const atEnd = s.page === last && s.panel >= Math.max(0, pages[last].panels.length - 1);
    if (atEnd && full && !state.finishedChapterIds.includes(chapter.id)) {
      dispatch({ type: 'finishChapter', chapterId: chapter.id, now: Date.now() });
      track({ name: 'chapter_complete', publicationId: chapter.id });
    }
    if (atEnd && !full) {
      setPreviewEnded(true);
      track({ name: 'preview_end', publicationId: chapter.id });
    }

    if (has(caps, 'fragments')) {
      const found = newlyFound(fragments.filter((f) => f.seriesId === key), before, position).filter((f) => !state.celebratedFragmentIds.includes(f.id));
      if (found[0]) {
        dispatch({ type: 'celebrate', fragmentId: found[0].id });
        router.push(`/fragment/${found[0].id}`);
      }
    }
  };

  const onGlyph = (g: GlyphHotspot) => {
    dispatch({ type: 'discoverGlyph', glyphId: g.id, now: Date.now() });
    setEcho(g);
  };
  const setMode = (m: ReadingMode) => {
    dispatch({ type: 'setMode', seriesId: series.id, mode: m, remember });
    track({ name: 'mode_change', mode: m });
  };
  // Past the last panel: the end sheet for a full chapter, else the preview end.
  const onEnd = () => (full ? setEnded(true) : setPreviewEnded(true));
  const stepBy = (dir: 1 | -1) => {
    const t = sigilStep(pages, step, dir, fullPage);
    if (t) report(t);
    else if (dir === 1) onEnd();
  };
  /** One step forward or back in any mode (keyboard, chrome buttons). */
  const turn = (dir: 1 | -1) => {
    if (mode === 'sigil') return stepBy(dir);
    const moved = nav.current?.turn(dir) ?? false;
    if (!moved && dir === 1 && !full) setPreviewEnded(true);
  };
  /** Jump to the top of a page (scrubber, Home/End). */
  const goTo = (target: number) => {
    const p = Math.min(Math.max(0, target), pages.length - 1);
    if (mode === 'sigil') {
      if (p !== step.page) report({ page: p, panel: fullPage ? Math.max(0, pages[p].panels.length - 1) : 0 });
    } else nav.current?.goTo(p);
  };
  const toggleFullPage = () => {
    // Back from the whole page to its first panel, so reading resumes in order.
    if (fullPage) setStep((s) => ({ page: s.page, panel: 0 }));
    // Showing the whole page counts as reading it to its last panel (as in Pages
    // mode), so finishing the chapter and fragments on later panels still register.
    else if (page) report({ page: step.page, panel: Math.max(0, page.panels.length - 1) });
    setFullPage((f) => !f);
  };
  // Opened from a link (web) there is nothing to go back to: go to the series or Library.
  const close = () => (router.canGoBack() ? router.back() : router.replace(local ? '/library' : `/series/${series.id}`));
  const overlay = settings || !!echo || powOpen || previewEnded || ended;
  const closeTop = () => {
    if (settings) setSettings(false);
    else if (echo) setEcho(null);
    else if (powOpen) setPowOpen(false);
    else if (ended) setEnded(false);
    else if (previewEnded) setPreviewEnded(false);
    else close();
  };
  const act = (a: NavAction) => {
    if (a === 'close') return closeTop();
    if (overlay) return;
    if (a === 'menu') return setChrome((c) => !c);
    if (a === 'next' || a === 'prev') return turn(a === 'next' ? 1 : -1);
    goTo(a === 'first' ? 0 : pages.length - 1);
  };

  // Keyboard (web and desktop): arrows, space, page keys, Home/End, Esc, M.
  // Only while this screen is in front: the Fragment screen covers a still-mounted reader.
  const focused = useIsFocused();
  const latestAct = useRef(act);
  useEffect(() => {
    latestAct.current = act;
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !focused) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const onControl = !!el?.closest?.('button, a[href], [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"]');
      const a = keyAction({ key: e.key, shift: e.shiftKey, modifier: e.metaKey || e.ctrlKey || e.altKey, onControl, mode, direction });
      if (!a) return;
      e.preventDefault();
      latestAct.current(a);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, direction, focused]);
  const ink = state.readerTheme === 'light' ? color.soot : color.bone;
  const endCard = full ? <ChapterEnd chapter={chapter} series={series} caps={caps} local={local} onClose={close} /> : undefined;
  const fade = reduceMotion ? {} : { entering: FadeIn.duration(160), exiting: FadeOut.duration(160) };

  return (
    <View style={{ flex: 1, backgroundColor: background }}>
      {/* Immersive reading: the status bar leaves with the reader chrome. */}
      <StatusBar style="light" hidden={!chrome} animated />
      {mode === 'sigil' && (
        <SigilReader
          chapter={chapter}
          pageCount={readable}
          reduceMotion={reduceMotion}
          step={step}
          direction={direction}
          transition={state.transition}
          furthest={furthest}
          echoEnabled={showEcho}
          fullPage={fullPage}
          onStep={report}
          onGlyph={onGlyph}
          onMenu={() => setChrome((c) => !c)}
          onEnd={onEnd}
          onInteract={() => setChrome(false)}
          insets={insets}
        />
      )}
      {mode === 'scroll' && (
        <ScrollReader
          chapter={chapter}
          pageCount={readable}
          initial={step}
          background={background}
          furthest={furthest}
          echoEnabled={showEcho}
          showPins={showPins}
          onStep={report}
          onGlyph={onGlyph}
          onTap={() => setChrome((c) => !c)}
          reduceMotion={reduceMotion}
          nav={nav}
          end={endCard}
        />
      )}
      {mode === 'pages' && (
        <PagesReader
          chapter={chapter}
          pageCount={readable}
          initialPage={step.page}
          direction={direction}
          fit={state.fit}
          background={background}
          furthest={furthest}
          echoEnabled={showEcho}
          showPins={showPins}
          reduceMotion={reduceMotion}
          onStep={report}
          onGlyph={onGlyph}
          onTap={() => setChrome((c) => !c)}
          nav={nav}
          end={endCard}
        />
      )}

      {chrome && (
        <>
          {/* Layout animations need a plain view (they measure it), so the gradients sit inside one. */}
          <Animated.View {...fade} style={styles.topBar}>
            <LinearGradient colors={['rgba(11,10,9,0.97)', 'rgba(11,10,9,0.9)', 'rgba(11,10,9,0)']} locations={[0, 0.72, 1]} style={[styles.top, { paddingTop: insets.top + 4 }]}>
              <IconButton label="Close reader" onPress={close}>
                <Back />
              </IconButton>
              <View style={{ flex: 1, gap: 2 }}>
                <T v="bodyStrong" numberOfLines={1}>
                  {chapterName(chapter)}
                </T>
                <T v="mono" style={{ fontSize: 11 }} numberOfLines={1}>
                  {format ? `${format.toUpperCase()} · ` : `${series.title.toUpperCase()} · `}PAGE {page?.label}
                  {mode === 'sigil' && page && page.panels.length > 0 && !fullPage ? ` · PANEL ${step.panel + 1}/${page.panels.length}` : ''}
                  {!full ? ' · PREVIEW' : ''}
                </T>
              </View>
              {has(caps, 'verification') && <PowSeal result={verify} onPress={verify?.status === 'mismatch' ? () => setPowOpen(true) : undefined} />}
              <IconButton
                label={bookmarked ? 'Remove bookmark' : 'Bookmark this page'}
                onPress={() => dispatch({ type: 'toggleBookmark', key, chapterId: chapter.id, page: step.page, now: Date.now() })}
              >
                <Bookmark filled={bookmarked} />
              </IconButton>
              <IconButton label="Reading settings" onPress={() => setSettings(true)}>
                <Settings />
              </IconButton>
            </LinearGradient>
          </Animated.View>

          <Animated.View {...fade} style={styles.bottomBar}>
            <LinearGradient colors={['rgba(11,10,9,0)', 'rgba(11,10,9,0.96)']} style={[styles.bottom, { paddingBottom: insets.bottom + 14 }]}>
              {mode === 'sigil' && (
                <IconButton label={`${direction === 'rtl' ? 'Next' : 'Previous'} ${fullPage ? 'page' : 'panel'}`} onPress={() => stepBy(direction === 'rtl' ? 1 : -1)} style={styles.navBtn}>
                  <T v="mono" style={{ color: color.bone, fontSize: 16 }}>
                    ‹
                  </T>
                </IconButton>
              )}
              <T v="mono">P. {page?.label}</T>
              <Scrubber
                value={progress}
                totalPages={chapter.pages.length}
                readablePages={pages.length}
                page={step.page}
                pageLabel={(i) => chapter.pages[i]?.label ?? String(i + 1)}
                onSeek={goTo}
                style={{ flex: 1 }}
              />
              <T v="mono">
                {chapter.pages.length} PP
              </T>
              {mode === 'sigil' && (
                <>
                  <Pressable accessibilityRole="button" accessibilityLabel={fullPage ? 'Back to panel view' : 'Show full page'} onPress={toggleFullPage} style={styles.pill}>
                    <T v="mono" style={{ color: color.bone }}>
                      {fullPage ? 'PANEL' : 'PAGE'}
                    </T>
                  </Pressable>
                  <IconButton label={`${direction === 'rtl' ? 'Previous' : 'Next'} ${fullPage ? 'page' : 'panel'}`} onPress={() => stepBy(direction === 'rtl' ? -1 : 1)} style={styles.navBtn}>
                    <T v="mono" style={{ color: color.bone, fontSize: 16 }}>
                      ›
                    </T>
                  </IconButton>
                </>
              )}
            </LinearGradient>
          </Animated.View>
        </>
      )}

      {previewEnded && !full && (
        <View style={[styles.previewEnd, { paddingBottom: insets.bottom + 24 }]} accessibilityViewIsModal>
          <T v="kicker">End of preview</T>
          <T v="title" style={{ color: ink === color.soot ? color.bone : ink }}>
            Keep reading {chapter.label ?? chapter.title}
          </T>
          <T v="body">Choose an edition to read the complete chapter. Every edition includes the full chapter.</T>
          <Button label="See editions" onPress={() => router.replace(`/editions/${chapter.id}`)} />
          <Button kind="ghost" label="Back to preview" onPress={() => setPreviewEnded(false)} />
        </View>
      )}

      {ended && full && mode === 'sigil' && (
        <View style={[StyleSheet.absoluteFill, styles.endScrim, { paddingBottom: insets.bottom + 16, paddingTop: insets.top + 16 }]} accessibilityViewIsModal>
          <ChapterEnd chapter={chapter} series={series} caps={caps} local={local} onClose={close} />
          <Button kind="ghost" label="Stay on this page" onPress={() => setEnded(false)} style={{ maxWidth: 520, width: '100%', alignSelf: 'center' }} />
        </View>
      )}

      {echo && <EchoCard entryId={echo.codexEntryId} furthest={furthest} onClose={() => setEcho(null)} />}
      {settings && (
        <SettingsSheet
          modes={modes}
          mode={mode}
          onMode={setMode}
          fit={state.fit}
          onFit={(f) => dispatch({ type: 'set', patch: { fit: f } })}
          theme={state.readerTheme}
          onTheme={(t) => dispatch({ type: 'set', patch: { readerTheme: t } })}
          motion={state.motion}
          onMotion={(m) => dispatch({ type: 'set', patch: { motion: m } })}
          echoAvailable={has(caps, 'echo')}
          remember={remember}
          onRemember={(v) => dispatch({ type: 'setMode', seriesId: series.id, mode, remember: v })}
          transition={state.transition}
          onTransition={(t) => dispatch({ type: 'set', patch: { transition: t } })}
          echoEnabled={state.echoEnabled}
          onEcho={(v) => dispatch({ type: 'set', patch: { echoEnabled: v } })}
          seriesTitle={series.title}
          panels={
            local
              ? {
                  enabled: state.autoPanels,
                  status: scanStatus(scan ?? { scanned: 0, total: 0, withPanels: 0 }, state.autoPanels),
                  onToggle: (v) => dispatch({ type: 'set', patch: { autoPanels: v } }),
                  onRescan: () => dispatch({ type: 'rescanPanels', id: localIdOf(chapter.id) }),
                  canRescan: state.autoPanels && !!scan && scan.scanned >= scan.total,
                }
              : undefined
          }
          onClose={() => setSettings(false)}
        />
      )}
      {powOpen && verify?.status === 'mismatch' && <PowSheet result={verify} chapter={chapter} onClose={() => setPowOpen(false)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: { position: 'absolute', left: 0, right: 0, top: 0 },
  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 8, paddingBottom: 18 },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 24 },
  pill: { paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.full, borderWidth: 1, borderColor: color.ash, minHeight: 32, justifyContent: 'center' },
  navBtn: { borderRadius: radius.full, borderWidth: 1, borderColor: color.ash },
  endScrim: { backgroundColor: color.scrim, justifyContent: 'flex-end', paddingHorizontal: 16, gap: 10 },
  previewEnd: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 14, padding: 24, borderTopLeftRadius: 26, borderTopRightRadius: 26, backgroundColor: color.char, borderTopWidth: 1, borderColor: color.ash, maxWidth: 640, alignSelf: 'center', width: '100%' },
});
