import { useEffect, useRef } from 'react';

import { isScanned, scanProgress, type ScanProgress } from '@/domain/library';
import { PANEL_ALGO_VERSION, scanOrder } from '@/domain/panels/detect';
import type { NormRect } from '@/domain/types';
import { scanPageFile } from '@/services/panel-scan';

import { useDispatch, useReader } from './store';

/** Pages scanned between saves of the results (the first page saves at once). */
const BATCH = 4;
/** Breathing room between pages so reading stays smooth. */
const GAP_MS = 24;

/**
 * Scan an imported comic's pages for panels in the background, nearest the
 * reader's page first, and save results as they arrive. Safe to mount on
 * every open: pages already scanned by the current algorithm are skipped.
 */
export function usePanelScan(pubId: string | undefined, srcs: string[], startPage: number): ScanProgress | undefined {
  const dispatch = useDispatch();
  const enabled = useReader((s) => s.autoPanels);
  const pub = useReader((s) => (pubId ? s.library.find((p) => p.id === pubId) : undefined));
  const latest = useRef({ pub, srcs, startPage });
  useEffect(() => {
    latest.current = { pub, srcs, startPage };
  });
  const current = pub?.panelsV === PANEL_ALGO_VERSION;
  const ready = srcs.length > 0 && srcs.every(Boolean);

  useEffect(() => {
    if (!pubId || !enabled || !ready) return;
    let cancelled = false;
    (async () => {
      const { pub: p, srcs: files, startPage: start } = latest.current;
      if (!p) return;
      const todo = scanOrder(start, p.pages.length).filter((i) => !isScanned(p, i));
      let batch: Record<string, NormRect[]> = {};
      let queued = 0;
      const flush = () => {
        if (queued === 0) return;
        dispatch({ type: 'setPanels', id: pubId, version: PANEL_ALGO_VERSION, direction: p.direction, pages: batch });
        batch = {};
        queued = 0;
      };
      for (const i of todo) {
        if (cancelled) break;
        const page = p.pages[i];
        try {
          batch[page.id] = await scanPageFile(files[i], page.width, p.direction);
          queued++;
        } catch {
          // The image engine failed on this page: leave it unscanned and move on.
        }
        if (queued >= BATCH || (queued === 1 && Object.keys(batch).length === 1 && i === todo[0])) flush();
        await new Promise((r) => setTimeout(r, GAP_MS));
      }
      flush();
    })();
    return () => {
      cancelled = true;
    };
    // Restart when the comic, the setting, or the algorithm version (rescan) changes, not per result.
  }, [pubId, enabled, ready, current, dispatch]);

  return pub && enabled ? scanProgress(pub) : undefined;
}
