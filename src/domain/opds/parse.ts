import { XMLParser } from 'fast-xml-parser';

import { resolveLink } from './url';
import { MAX_ENTRIES, MAX_FEED_BYTES, OpdsError, type Acquisition, type AcquisitionFormat, type Feed, type FeedEntry } from './types';

/**
 * OPDS parsing. Komga and Kavita both serve OPDS 1.2 (Atom); Komga also serves
 * OPDS 2.0 (JSON). Both become the same `Feed`. Everything is bounded (size,
 * entries, string lengths) and every link is resolved against the feed's own
 * address and dropped unless it passes the transport rules in url.ts.
 */

const ACQ = 'http://opds-spec.org/acquisition';
const IMAGE = 'http://opds-spec.org/image';
const THUMB = 'http://opds-spec.org/image/thumbnail';
const PSE = 'http://vaemendis.net/opds-pse/stream';

const clip = (s: unknown, max: number): string => (typeof s === 'string' ? s.trim().slice(0, max) : typeof s === 'number' ? String(s) : '');
const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const text = (v: unknown, max = 300): string => {
  if (v && typeof v === 'object') return clip((v as Record<string, unknown>)['#text'], max);
  return clip(v, max);
};

export function formatOf(type: string, href: string): AcquisitionFormat {
  const t = type.toLowerCase();
  const ext = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(href)?.[1]?.toLowerCase();
  if (t.includes('pdf') || ext === 'pdf') return 'pdf';
  if (t.includes('epub') || ext === 'epub') return 'epub';
  if (t.includes('rar') || t.includes('cbr') || ext === 'cbr' || ext === 'rar') return 'cbr';
  if (t.includes('comicbook+zip') || t.includes('cbz') || ext === 'cbz' || t === 'application/zip' || t === 'application/x-zip-compressed') return 'cbz';
  return 'other';
}

/** Which acquisition to download: a comic archive first, then PDF. */
export function preferredAcquisition(list: readonly Acquisition[]): Acquisition | undefined {
  return list.find((a) => a.format === 'cbz') ?? list.find((a) => a.format === 'pdf');
}

/** Importable by EchoReader today. */
export const canImport = (e: FeedEntry): boolean => !!preferredAcquisition(e.acquisitions);

// ── Atom (OPDS 1.2) ─────────────────────────────────────────────────────────

type Raw = Record<string, unknown>;

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  isArray: (name) => name === 'entry' || name === 'link' || name === 'author' || name === 'category',
});

const attr = (o: Raw, name: string): string => clip(o[`@_${name}`], 4096);

function atomEntry(raw: Raw, base: string): FeedEntry | null {
  const links = asArray(raw.link as Raw[]);
  const acquisitions: Acquisition[] = [];
  let navigate: string | undefined;
  let cover: string | undefined;
  let thumbnail: string | undefined;
  let pageCount: number | undefined;

  for (const l of links) {
    const rel = attr(l, 'rel');
    const type = attr(l, 'type');
    const href = resolveLink(attr(l, 'href'), base);
    if (!href) continue;
    if (rel.startsWith(ACQ)) acquisitions.push({ href, type, format: formatOf(type, href) });
    else if (rel === THUMB) thumbnail ??= href;
    else if (rel === IMAGE) cover ??= href;
    else if (rel === PSE) {
      const n = Number(attr(l, 'pse:count'));
      if (Number.isInteger(n) && n > 0 && n < 100000) pageCount = n;
    } else if (!navigate && /atom\+xml|opds-catalog/i.test(type) && rel !== 'search' && rel !== 'self') navigate = href;
  }

  const title = text(raw.title);
  if (!title) return null;
  const id = text(raw.id, 500) || navigate || acquisitions[0]?.href;
  if (!id) return null;
  if (acquisitions.length === 0 && !navigate) return null;

  const authors = asArray(raw.author as Raw[])
    .map((a) => text(a?.name, 120))
    .filter(Boolean)
    .slice(0, 8);
  const summary = text(raw.summary, 2000) || text(raw.content, 2000) || undefined;
  return {
    id,
    title,
    summary,
    authors,
    navigate: acquisitions.length === 0 ? navigate : undefined,
    acquisitions: acquisitions.slice(0, 8),
    cover: cover ?? thumbnail,
    thumbnail: thumbnail ?? cover,
    pageCount,
    updated: text(raw.updated, 40) || undefined,
  };
}

function parseAtom(body: string, base: string): Feed {
  let doc: Raw;
  try {
    doc = xml.parse(body) as Raw;
  } catch {
    throw new OpdsError('not-opds', 'bad XML');
  }
  const feed = doc?.feed as Raw | undefined;
  if (!feed || typeof feed !== 'object') throw new OpdsError('not-opds', 'no feed element');

  const entries = asArray(feed.entry as Raw[])
    .slice(0, MAX_ENTRIES)
    .map((e) => atomEntry(e, base))
    .filter((e): e is FeedEntry => !!e);

  let next: string | undefined;
  for (const l of asArray(feed.link as Raw[])) {
    if (attr(l, 'rel') === 'next') next ??= resolveLink(attr(l, 'href'), base) ?? undefined;
  }
  return { title: text(feed.title) || 'Catalog', entries, next };
}

// ── JSON (OPDS 2.0) ─────────────────────────────────────────────────────────

function linkList(v: unknown): Raw[] {
  return asArray(v as Raw[]).filter((l) => l && typeof l === 'object');
}

function relOf(l: Raw): string[] {
  return asArray(l.rel as string | string[]).filter((r): r is string => typeof r === 'string');
}

function authorsOf(meta: Raw): string[] {
  return asArray(meta.author as unknown)
    .map((a) => (typeof a === 'string' ? clip(a, 120) : text((a as Raw)?.name, 120)))
    .filter(Boolean)
    .slice(0, 8);
}

function jsonPublication(raw: Raw, base: string): FeedEntry | null {
  const meta = (raw.metadata ?? {}) as Raw;
  const title = text(meta.title);
  if (!title) return null;
  const acquisitions: Acquisition[] = [];
  for (const l of linkList(raw.links)) {
    if (!relOf(l).some((r) => r.startsWith(ACQ))) continue;
    const href = resolveLink(clip(l.href, 4096), base);
    const type = clip(l.type, 120);
    if (href) acquisitions.push({ href, type, format: formatOf(type, href) });
  }
  if (acquisitions.length === 0) return null;
  const images = linkList(raw.images);
  const pick = (i: Raw | undefined) => (i ? (resolveLink(clip(i.href, 4096), base) ?? undefined) : undefined);
  const first = pick(images[0]);
  const n = Number(meta.numberOfPages);
  return {
    id: text(meta.identifier, 500) || acquisitions[0].href,
    title,
    summary: text(meta.description, 2000) || undefined,
    authors: authorsOf(meta),
    acquisitions: acquisitions.slice(0, 8),
    cover: first,
    thumbnail: pick(images[images.length - 1]) ?? first,
    pageCount: Number.isInteger(n) && n > 0 && n < 100000 ? n : undefined,
    updated: text(meta.modified, 40) || undefined,
  };
}

function jsonNavigation(raw: Raw, base: string): FeedEntry | null {
  const title = text(raw.title);
  const href = resolveLink(clip(raw.href, 4096), base);
  if (!title || !href) return null;
  return { id: href, title, authors: [], navigate: href, acquisitions: [] };
}

function parseJson(body: string, base: string): Feed {
  let doc: Raw;
  try {
    doc = JSON.parse(body) as Raw;
  } catch {
    throw new OpdsError('not-opds', 'bad JSON');
  }
  if (!doc || typeof doc !== 'object' || (!doc.metadata && !doc.publications && !doc.navigation && !doc.groups)) throw new OpdsError('not-opds', 'not an OPDS 2 feed');

  const entries: FeedEntry[] = [];
  const add = (e: FeedEntry | null) => {
    if (e && entries.length < MAX_ENTRIES) entries.push(e);
  };
  for (const n of linkList(doc.navigation)) add(jsonNavigation(n, base));
  for (const p of linkList(doc.publications)) add(jsonPublication(p, base));
  for (const g of linkList(doc.groups)) {
    for (const n of linkList(g.navigation)) add(jsonNavigation(n, base));
    for (const p of linkList(g.publications)) add(jsonPublication(p, base));
  }
  let next: string | undefined;
  for (const l of linkList(doc.links)) if (relOf(l).includes('next')) next ??= resolveLink(clip(l.href, 4096), base) ?? undefined;
  return { title: text((doc.metadata as Raw | undefined)?.title) || 'Catalog', entries, next };
}

/** Parse a feed body fetched from `base`. Throws OpdsError('not-opds' | 'too-large'). */
export function parseFeed(body: string, base: string): Feed {
  if (body.length > MAX_FEED_BYTES) throw new OpdsError('too-large', 'feed');
  const head = body.trimStart();
  if (head.startsWith('{')) return parseJson(body, base);
  if (head.startsWith('<')) return parseAtom(body, base);
  throw new OpdsError('not-opds', 'unrecognised body');
}
