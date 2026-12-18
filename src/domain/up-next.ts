/**
 * What to offer when a reader finishes a chapter.
 *
 *   read      the next chapter can be opened now (free, entitled, or a preview)
 *   editions  the next chapter exists and has pages, but must be unlocked first
 *   soon      the next chapter is announced but its pages are not released
 *   none      this was the last chapter in the series (or a one-off import)
 *
 * Pure: the caller supplies how to look a chapter up and whether it can open.
 */

export type UpNext =
  { kind: 'read'; chapterId: string } | { kind: 'editions'; chapterId: string } | { kind: 'soon'; chapterId: string } | { kind: 'none' };

export type UpNextLookup = (chapterId: string) => { pageCount: number; canOpen: boolean } | undefined;

export function upNext(chapterIds: readonly string[], currentId: string, lookup: UpNextLookup): UpNext {
  const i = chapterIds.indexOf(currentId);
  if (i < 0) return { kind: 'none' };
  // Skip ids the catalog no longer knows (withdrawn); stop at the first real one.
  for (const id of chapterIds.slice(i + 1)) {
    const next = lookup(id);
    if (!next) continue;
    if (next.pageCount === 0) return { kind: 'soon', chapterId: id };
    return next.canOpen ? { kind: 'read', chapterId: id } : { kind: 'editions', chapterId: id };
  }
  return { kind: 'none' };
}
