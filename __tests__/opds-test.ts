import { basicAuthorization, bytesToBase64, mediaHeaders, requestHeaders } from '@/domain/opds/auth';
import { downloadFile, loadFeed, testConnection, type Connection, type HttpFetch, type HttpResponse } from '@/domain/opds/client';
import { canImport, formatOf, parseFeed, preferredAcquisition } from '@/domain/opds/parse';
import { OpdsError, MAX_ENTRIES } from '@/domain/opds/types';
import { checkServerUrl, displayHost, isLocalHost, resolveLink, sameOrigin } from '@/domain/opds/url';

// ── URLs ────────────────────────────────────────────────────────────────────

describe('checkServerUrl', () => {
  it('accepts https anywhere and normalises', () => {
    expect(checkServerUrl('https://comics.example.com/')).toEqual({ ok: true, url: 'https://comics.example.com', secure: true });
    expect(checkServerUrl('  https://comics.example.com/opds/v1.2/catalog#x ')).toEqual({ ok: true, url: 'https://comics.example.com/opds/v1.2/catalog', secure: true });
  });

  it('accepts plain http only for local-network servers', () => {
    for (const u of ['http://192.168.1.20:25600', 'http://10.0.0.5', 'http://172.16.4.2:8080', 'http://localhost:25600', 'http://nas:5000', 'http://mini.local:25600', 'http://127.0.0.1:3000', 'http://100.101.102.103:25600', 'http://[::1]:25600']) {
      const r = checkServerUrl(u);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.secure).toBe(false);
    }
    for (const u of ['http://comics.example.com', 'http://8.8.8.8', 'http://172.32.0.1', 'http://192.169.1.1', 'http://100.128.0.1', 'http://komga.lan.example.org']) {
      expect(checkServerUrl(u).ok).toBe(false);
    }
  });

  it('guesses the scheme when none is typed', () => {
    expect(checkServerUrl('192.168.1.20:25600')).toEqual({ ok: true, url: 'http://192.168.1.20:25600', secure: false });
    expect(checkServerUrl('nas:5000/opds')).toEqual({ ok: true, url: 'http://nas:5000/opds', secure: false });
    expect(checkServerUrl('comics.example.com')).toEqual({ ok: true, url: 'https://comics.example.com', secure: true });
  });

  it('rejects credentials in the address, other schemes, and junk', () => {
    expect(checkServerUrl('https://me:secret@comics.example.com')).toMatchObject({ ok: false });
    expect(checkServerUrl('ftp://nas/files')).toMatchObject({ ok: false });
    expect(checkServerUrl('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(checkServerUrl('file:///etc/passwd')).toMatchObject({ ok: false });
    expect(checkServerUrl('')).toMatchObject({ ok: false, reason: 'Enter the server address.' });
    expect(checkServerUrl('http://')).toMatchObject({ ok: false });
    expect(checkServerUrl('not a url')).toMatchObject({ ok: false });
  });

  it('keeps a meaningful trailing slash so relative feed links resolve inside the catalog folder', () => {
    const r = checkServerUrl('http://nas/opds/');
    expect(r).toEqual({ ok: true, url: 'http://nas/opds/', secure: false });
    expect(r.ok && resolveLink('books', r.url)).toBe('http://nas/opds/books');
    expect(checkServerUrl('http://nas/opds')).toMatchObject({ url: 'http://nas/opds' });
    expect(checkServerUrl('https://a.example.com/')).toMatchObject({ url: 'https://a.example.com' });
    expect(checkServerUrl('https://a.example.com/?x=1')).toMatchObject({ url: 'https://a.example.com/?x=1' });
  });

  it('explains the https rule in plain words', () => {
    const r = checkServerUrl('http://comics.example.com');
    expect(!r.ok && r.reason).toMatch(/https/);
  });

  it('isLocalHost', () => {
    expect(isLocalHost('192.168.0.1')).toBe(true);
    expect(isLocalHost('999.1.1.1')).toBe(false);
    expect(isLocalHost('[fe80::1]')).toBe(true);
    expect(isLocalHost('[2606:4700::1111]')).toBe(false);
    expect(isLocalHost('')).toBe(false);
  });
});

describe('resolveLink', () => {
  const base = 'http://192.168.1.20:25600/opds/v1.2/catalog';
  it('resolves relative links against the feed', () => {
    expect(resolveLink('/api/v1/books/1/file.cbz', base)).toBe('http://192.168.1.20:25600/api/v1/books/1/file.cbz');
    expect(resolveLink('series?page=2', base)).toBe('http://192.168.1.20:25600/opds/v1.2/series?page=2');
  });
  it('drops links that fail the transport rules or are malformed', () => {
    expect(resolveLink('http://evil.example.com/x.cbz', base)).toBeNull();
    expect(resolveLink('javascript:alert(1)', base)).toBeNull();
    expect(resolveLink('data:text/html,hi', base)).toBeNull();
    expect(resolveLink('http://u:p@192.168.1.20/x', base)).toBeNull();
    expect(resolveLink('', base)).toBeNull();
    expect(resolveLink('x'.repeat(5000), base)).toBeNull();
  });
  it('allows a link from a local feed to another https host (credentials still stay home, see auth)', () => {
    expect(resolveLink('https://cdn.example.com/cover.jpg', base)).toBe('https://cdn.example.com/cover.jpg');
  });
  it('sameOrigin and displayHost', () => {
    expect(sameOrigin('https://a.com/x', 'https://a.com/y')).toBe(true);
    expect(sameOrigin('https://a.com', 'https://a.com:8443')).toBe(false);
    expect(sameOrigin('https://a.com', 'http://a.com')).toBe(false);
    expect(displayHost('http://192.168.1.20:25600/api/opds/SECRET-KEY/')).toBe('192.168.1.20:25600');
    expect(displayHost('nope')).toBe('');
  });
});

// ── Auth ────────────────────────────────────────────────────────────────────

describe('auth', () => {
  it('encodes Basic credentials as UTF-8 base64', () => {
    expect(basicAuthorization('Aladdin', 'open sesame')).toBe('Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==');
    expect(basicAuthorization('josé', 'pässwörd')).toBe(`Basic ${Buffer.from('josé:pässwörd', 'utf8').toString('base64')}`);
  });
  it('base64 handles every padding length', () => {
    for (const s of ['', 'a', 'ab', 'abc', 'abcd']) expect(bytesToBase64(new TextEncoder().encode(s))).toBe(Buffer.from(s).toString('base64'));
  });
  it('sends credentials only to the configured origin', () => {
    const server = 'http://192.168.1.20:25600';
    const creds = { kind: 'basic', username: 'u', password: 'p' } as const;
    expect(requestHeaders(server, creds, 'http://192.168.1.20:25600/opds').Authorization).toMatch(/^Basic /);
    expect(requestHeaders(server, creds, 'https://cdn.example.com/cover.jpg').Authorization).toBeUndefined();
    expect(requestHeaders(server, creds, 'http://192.168.1.20:9999/x').Authorization).toBeUndefined(); // other port = other origin
    expect(requestHeaders(server, { kind: 'none' }, server).Authorization).toBeUndefined();
    expect(mediaHeaders(server, creds, server).Accept).toBeUndefined();
    expect(mediaHeaders(server, creds, server).Authorization).toMatch(/^Basic /);
  });
});

// ── Parsing ─────────────────────────────────────────────────────────────────

const BASE = 'http://192.168.1.20:25600/opds/v1.2/catalog';

const KOMGA_ROOT = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog" xmlns:pse="http://vaemendis.net/opds-pse/ns">
  <id>root</id><title>Komga OPDS catalog</title><updated>2026-12-18T10:00:00Z</updated>
  <author><name>Komga</name></author>
  <link rel="self" href="/opds/v1.2/catalog" type="application/atom+xml;profile=opds-catalog;kind=navigation"/>
  <link rel="search" href="/opds/v1.2/search" type="application/opensearchdescription+xml"/>
  <entry><id>keepReading</id><title>Keep Reading</title><updated>2026-12-18T10:00:00Z</updated><content type="text">Continue reading</content>
    <link rel="subsection" type="application/atom+xml;profile=opds-catalog;kind=acquisition" href="/opds/v1.2/keep-reading"/></entry>
  <entry><id>allSeries</id><title>All series</title><updated>2026-12-18T10:00:00Z</updated>
    <link rel="subsection" type="application/atom+xml;profile=opds-catalog;kind=navigation" href="/opds/v1.2/series"/></entry>
</feed>`;

const KOMGA_BOOKS = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:pse="http://vaemendis.net/opds-pse/ns">
  <id>series-1</id><title>Saga &amp; Friends</title>
  <link rel="next" href="/opds/v1.2/series/1?page=1" type="application/atom+xml;profile=opds-catalog;kind=acquisition"/>
  <entry><id>0A1B2C</id><title>Saga 01</title><updated>2026-12-01T00:00:00Z</updated>
    <author><name>Brian K. Vaughan</name></author><author><name>Fiona Staples</name></author>
    <summary>Two lovers from opposite sides of a war.</summary>
    <link rel="http://opds-spec.org/image" type="image/jpeg" href="/api/v1/books/0A1B2C/thumbnail"/>
    <link rel="http://opds-spec.org/image/thumbnail" type="image/jpeg" href="/api/v1/books/0A1B2C/thumbnail"/>
    <link rel="http://opds-spec.org/acquisition" type="application/zip" href="/api/v1/books/0A1B2C/file/Saga%2001.cbz"/>
    <link rel="http://vaemendis.net/opds-pse/stream" type="image/jpeg" href="/api/v1/books/0A1B2C/pages/{pageNumber}?zero_based=true" pse:count="160"/></entry>
  <entry><id>0D3E4F</id><title>Manual (PDF only)</title>
    <link rel="http://opds-spec.org/acquisition" type="application/pdf" href="/api/v1/books/0D3E4F/file/manual.pdf"/></entry>
  <entry><id>0X</id><title>Old CBR</title>
    <link rel="http://opds-spec.org/acquisition" type="application/x-cbr" href="/api/v1/books/0X/file/old.cbr"/></entry>
  <entry><id>bad</id><title>Evil</title>
    <link rel="http://opds-spec.org/acquisition" type="application/zip" href="http://evil.example.com/steal.cbz"/></entry>
  <entry><id>untitled</id><link rel="http://opds-spec.org/acquisition" type="application/zip" href="/x.cbz"/></entry>
  <entry><id>nolinks</id><title>Nothing to open</title></entry>
</feed>`;

describe('parseFeed (OPDS 1.2 Atom)', () => {
  it('reads a navigation catalog', () => {
    const f = parseFeed(KOMGA_ROOT, BASE);
    expect(f.title).toBe('Komga OPDS catalog');
    expect(f.entries.map((e) => e.title)).toEqual(['Keep Reading', 'All series']);
    expect(f.entries[1].navigate).toBe('http://192.168.1.20:25600/opds/v1.2/series');
    expect(f.entries.every((e) => e.acquisitions.length === 0)).toBe(true);
    expect(f.next).toBeUndefined();
  });

  it('reads publications with authors, covers, page counts and formats; follows next', () => {
    const f = parseFeed(KOMGA_BOOKS, BASE);
    expect(f.title).toBe('Saga & Friends');
    expect(f.next).toBe('http://192.168.1.20:25600/opds/v1.2/series/1?page=1');
    const saga = f.entries[0];
    expect(saga).toMatchObject({ id: '0A1B2C', title: 'Saga 01', authors: ['Brian K. Vaughan', 'Fiona Staples'], pageCount: 160, summary: 'Two lovers from opposite sides of a war.' });
    expect(saga.acquisitions).toEqual([{ href: 'http://192.168.1.20:25600/api/v1/books/0A1B2C/file/Saga%2001.cbz', type: 'application/zip', format: 'cbz' }]);
    expect(saga.thumbnail).toBe('http://192.168.1.20:25600/api/v1/books/0A1B2C/thumbnail');
    expect(saga.navigate).toBeUndefined();
  });

  it('drops entries that are unsafe, untitled or have nothing to open or download', () => {
    const f = parseFeed(KOMGA_BOOKS, BASE);
    // 'Evil' (only link is an unsafe host), the untitled entry and the link-less entry are all gone.
    expect(f.entries.map((e) => e.title)).toEqual(['Saga 01', 'Manual (PDF only)', 'Old CBR']);
  });

  it('knows what it can import today', () => {
    const f = parseFeed(KOMGA_BOOKS, BASE);
    const [saga, pdf, cbr] = f.entries;
    expect(canImport(saga)).toBe(true);
    expect(canImport(pdf)).toBe(true);
    expect(canImport(cbr)).toBe(false);
    expect(preferredAcquisition(saga.acquisitions)?.format).toBe('cbz');
  });

  it('prefers a comic archive over PDF when both are offered', () => {
    const f = parseFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom"><title>t</title><entry><id>1</id><title>Both</title>
        <link rel="http://opds-spec.org/acquisition" type="application/pdf" href="/a.pdf"/>
        <link rel="http://opds-spec.org/acquisition/open-access" type="application/vnd.comicbook+zip" href="/a.cbz"/></entry></feed>`,
      BASE,
    );
    expect(preferredAcquisition(f.entries[0].acquisitions)?.href).toMatch(/a\.cbz$/);
  });

  it('formatOf uses the MIME type, then the file extension', () => {
    expect(formatOf('application/vnd.comicbook+zip', '/x')).toBe('cbz');
    expect(formatOf('application/zip', '/x')).toBe('cbz');
    expect(formatOf('application/octet-stream', '/files/Saga.CBZ?token=1')).toBe('cbz');
    expect(formatOf('application/pdf', '/x')).toBe('pdf');
    expect(formatOf('application/epub+zip', '/x')).toBe('epub');
    expect(formatOf('application/vnd.comicbook-rar', '/x')).toBe('cbr');
    expect(formatOf('', '/x.cb7')).toBe('other');
  });

  it('handles Kavita-style feeds (API key in the path, extension-only types)', () => {
    const kavita = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">
      <id>x</id><title>All Series</title>
      <entry><id>series-12</id><title>Berserk</title><summary>Guts.</summary>
        <link href="/api/opds/KEY-123/series/12" type="application/atom+xml;profile=opds-catalog" rel="subsection"/>
        <link href="/api/image/series-cover?seriesId=12&amp;apiKey=KEY-123" type="image/jpeg" rel="http://opds-spec.org/image"/></entry>
      <entry><id>chapter-7</id><title>Berserk v01</title>
        <link href="/api/opds/KEY-123/series/12/volume/1/chapter/7/download/Berserk-v01.cbz" type="application/octet-stream" rel="http://opds-spec.org/acquisition"/></entry>
    </feed>`;
    const f = parseFeed(kavita, 'http://nas:5000/api/opds/KEY-123');
    expect(f.entries[0].navigate).toBe('http://nas:5000/api/opds/KEY-123/series/12');
    expect(f.entries[0].cover).toBe('http://nas:5000/api/image/series-cover?seriesId=12&apiKey=KEY-123');
    expect(f.entries[1].acquisitions[0].format).toBe('cbz');
  });

  it('survives a single entry (XML gives an object, not an array) and CDATA/entities', () => {
    const f = parseFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom"><title><![CDATA[A & B]]></title><entry><id>1</id><title>One &amp; Only</title><content type="html">&lt;p&gt;hi&lt;/p&gt;</content>
        <link rel="subsection" type="application/atom+xml" href="/c"/></entry></feed>`,
      BASE,
    );
    expect(f.title).toBe('A & B');
    expect(f.entries).toHaveLength(1);
    expect(f.entries[0].title).toBe('One & Only');
  });

  it('is bounded: entry count, field lengths, size', () => {
    const many = Array.from({ length: MAX_ENTRIES + 50 }, (_, i) => `<entry><id>${i}</id><title>T${i}</title><link rel="subsection" type="application/atom+xml" href="/c${i}"/></entry>`).join('');
    expect(parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>t</title>${many}</feed>`, BASE).entries).toHaveLength(MAX_ENTRIES);
    const long = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>${'x'.repeat(5000)}</title></feed>`, BASE);
    expect(long.title.length).toBeLessThanOrEqual(300);
    expect(() => parseFeed(' '.repeat(5 * 1024 * 1024), BASE)).toThrow(OpdsError);
  });

  it('does not expand XML entity bombs', () => {
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;"><!ENTITY lol4 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">]>
      <feed xmlns="http://www.w3.org/2005/Atom"><title>&lol4;</title></feed>`;
    const t0 = Date.now();
    let title = '';
    try {
      title = parseFeed(bomb, BASE).title;
    } catch (e) {
      expect(e).toBeInstanceOf(OpdsError);
    }
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(title.length).toBeLessThanOrEqual(300);
  });

  it('rejects things that are not OPDS', () => {
    for (const body of ['', 'hello', '<html><body>Login</body></html>', '<feed', '{"nope":1}', '{bad json', '[]']) {
      expect(() => parseFeed(body, BASE)).toThrow(OpdsError);
    }
  });
});

describe('parseFeed (OPDS 2.0 JSON)', () => {
  const doc = {
    metadata: { title: 'Komga' },
    links: [{ rel: 'self', href: '/opds/v2/catalog' }, { rel: ['next'], href: '/opds/v2/catalog?page=2' }],
    navigation: [{ title: 'Libraries', href: '/opds/v2/libraries', type: 'application/opds+json', rel: 'subsection' }, { title: 'Bad', href: 'http://evil.example.com/x' }],
    publications: [
      {
        metadata: { title: 'Saga 02', identifier: 'urn:komga:book:9', author: [{ name: 'Brian K. Vaughan' }, 'Fiona Staples'], description: 'More saga.', numberOfPages: 150 },
        links: [{ rel: 'http://opds-spec.org/acquisition', href: '/api/v1/books/9/file/Saga-02.cbz', type: 'application/vnd.comicbook+zip' }],
        images: [{ href: '/api/v1/books/9/thumbnail', type: 'image/jpeg' }],
      },
      { metadata: { title: 'No file' }, links: [] },
    ],
    groups: [{ metadata: { title: 'Recent' }, publications: [{ metadata: { title: 'Grouped' }, links: [{ rel: 'http://opds-spec.org/acquisition', href: '/g.pdf', type: 'application/pdf' }] }] }],
  };
  it('reads navigation, publications and groups', () => {
    const f = parseFeed(JSON.stringify(doc), 'http://nas:25600/opds/v2/catalog');
    expect(f.title).toBe('Komga');
    expect(f.next).toBe('http://nas:25600/opds/v2/catalog?page=2');
    expect(f.entries.map((e) => e.title)).toEqual(['Libraries', 'Saga 02', 'Grouped']);
    expect(f.entries[1]).toMatchObject({ id: 'urn:komga:book:9', authors: ['Brian K. Vaughan', 'Fiona Staples'], pageCount: 150, thumbnail: 'http://nas:25600/api/v1/books/9/thumbnail' });
    expect(f.entries[1].acquisitions[0].format).toBe('cbz');
    expect(f.entries[2].acquisitions[0].format).toBe('pdf');
  });
});

// ── Client ──────────────────────────────────────────────────────────────────

const CONN: Connection = { url: 'http://192.168.1.20:25600', creds: { kind: 'basic', username: 'u', password: 'p' } };

const res = (status: number, body: string | Uint8Array, headers: Record<string, string> = {}, chunk = 0): HttpResponse => {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  const reads: Uint8Array[] = [];
  const size = chunk || bytes.length || 1;
  for (let i = 0; i < bytes.length; i += size) reads.push(bytes.subarray(i, i + size));
  let n = 0;
  let cancelled = false;
  const r: HttpResponse & { cancelled: () => boolean } = {
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    text: async () => new TextDecoder().decode(bytes),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    body: chunk
      ? {
          getReader: () => ({
            read: async () => (n < reads.length ? { done: false, value: reads[n++] } : { done: true }),
            cancel: async () => {
              cancelled = true;
            },
          }),
        }
      : null,
    cancelled: () => cancelled,
  };
  return r;
};

describe('loadFeed', () => {
  it('fetches with credentials to the server origin and parses', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const http: HttpFetch = async (url, init) => {
      seen.push({ url, headers: init.headers });
      return res(200, KOMGA_ROOT);
    };
    const feed = await loadFeed(CONN, 'http://192.168.1.20:25600/opds/v1.2/catalog', http);
    expect(feed.entries).toHaveLength(2);
    expect(seen[0].headers.Authorization).toMatch(/^Basic /);
  });

  it('never sends credentials to another origin, and refuses unsafe URLs outright', async () => {
    const seen: Record<string, string>[] = [];
    const http: HttpFetch = async (_u, init) => {
      seen.push(init.headers);
      return res(200, KOMGA_ROOT);
    };
    await loadFeed(CONN, 'https://other.example.com/feed', http);
    expect(seen[0].Authorization).toBeUndefined();
    await expect(loadFeed(CONN, 'http://public.example.com/feed', http)).rejects.toMatchObject({ code: 'blocked' });
    expect(seen).toHaveLength(1);
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [404, 'not-found'],
    [500, 'server'],
    [503, 'server'],
  ])('maps HTTP %i to %s', async (status, code) => {
    await expect(loadFeed(CONN, CONN.url, async () => res(status, ''))).rejects.toMatchObject({ code });
  });

  it('maps network failures, bad bodies and oversized feeds', async () => {
    await expect(loadFeed(CONN, CONN.url, async () => { throw new TypeError('Network request failed'); })).rejects.toMatchObject({ code: 'unreachable' });
    await expect(loadFeed(CONN, CONN.url, async () => res(200, '<html>login</html>'))).rejects.toMatchObject({ code: 'not-opds' });
    await expect(loadFeed(CONN, CONN.url, async () => res(200, KOMGA_ROOT, { 'content-length': String(50 * 1024 * 1024) }))).rejects.toMatchObject({ code: 'too-large' });
  });

  it('can be cancelled', async () => {
    const ctl = new AbortController();
    const http: HttpFetch = (_u, init) =>
      new Promise((_r, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const p = loadFeed(CONN, CONN.url, http, ctl.signal);
    ctl.abort();
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('times out a server that never answers', async () => {
    jest.useFakeTimers();
    try {
      const http: HttpFetch = (_u, init) =>
        new Promise((_r, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      const p = loadFeed(CONN, CONN.url, http);
      const assertion = expect(p).rejects.toMatchObject({ code: 'unreachable' });
      await jest.advanceTimersByTimeAsync(21_000);
      await assertion;
    } finally {
      jest.useRealTimers();
    }
  });

  // A server that sends headers, then never sends the body.
  const stalled = (headers: Record<string, string> = {}): HttpResponse => ({
    status: 200,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    text: () => new Promise(() => {}),
    arrayBuffer: () => new Promise(() => {}),
    body: { getReader: () => ({ read: () => new Promise(() => {}), cancel: async () => {} }) },
  });

  it('times out a server that stalls after sending headers', async () => {
    jest.useFakeTimers();
    try {
      const p = loadFeed(CONN, CONN.url, async () => stalled());
      const assertion = expect(p).rejects.toMatchObject({ code: 'unreachable' });
      await jest.advanceTimersByTimeAsync(21_000);
      await assertion;
    } finally {
      jest.useRealTimers();
    }
  });

  it('cancels a feed whose body is stalled', async () => {
    const ctl = new AbortController();
    const p = loadFeed(CONN, CONN.url, async () => stalled(), ctl.signal);
    await Promise.resolve();
    ctl.abort();
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('stops reading a feed at 4 MB even without Content-Length (and cancels the stream)', async () => {
    let reads = 0;
    let cancelled = false;
    const chunk = new Uint8Array(256 * 1024).fill(32);
    const endless: HttpResponse = {
      status: 200,
      headers: { get: () => null },
      text: async () => {
        throw new Error('must not buffer the whole body');
      },
      arrayBuffer: async () => {
        throw new Error('must not buffer the whole body');
      },
      body: {
        getReader: () => ({
          read: async () => (reads++, { done: false, value: chunk }),
          cancel: async () => {
            cancelled = true;
          },
        }),
      },
    };
    await expect(loadFeed(CONN, CONN.url, async () => endless)).rejects.toMatchObject({ code: 'too-large' });
    expect(reads).toBeLessThanOrEqual(17);
    expect(cancelled).toBe(true);
  });

  it('reads a streamed feed body normally', async () => {
    const f = await loadFeed(CONN, CONN.url, async () => res(200, KOMGA_ROOT, {}, 64));
    expect(f.entries).toHaveLength(2);
  });

  it('testConnection opens the root catalog', async () => {
    expect((await testConnection(CONN, async () => res(200, KOMGA_ROOT))).title).toBe('Komga OPDS catalog');
  });
});

describe('downloadFile', () => {
  const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
  const url = 'http://192.168.1.20:25600/api/v1/books/1/file/a.cbz';

  it('downloads, streaming with progress', async () => {
    const progress: [number, number][] = [];
    const out = await downloadFile(CONN, url, async () => res(200, bytes, { 'content-length': '1000' }, 300), { maxBytes: 5000, onProgress: (a, b) => progress.push([a, b]) });
    expect(Array.from(out)).toEqual(Array.from(bytes));
    expect(progress.map((p) => p[0])).toEqual([300, 600, 900, 1000]);
    expect(progress.every((p) => p[1] === 1000)).toBe(true);
  });

  it('works without a streaming body', async () => {
    const out = await downloadFile(CONN, url, async () => res(200, bytes), { maxBytes: 5000 });
    expect(out).toHaveLength(1000);
  });

  it('refuses a file over the limit from Content-Length, before reading it', async () => {
    const r = res(200, bytes, { 'content-length': '100000' }, 300);
    await expect(downloadFile(CONN, url, async () => r, { maxBytes: 5000 })).rejects.toMatchObject({ code: 'too-large' });
  });

  it('refuses a server that lies about (or omits) the length while streaming', async () => {
    const r = res(200, new Uint8Array(10_000), {}, 1000);
    await expect(downloadFile(CONN, url, async () => r, { maxBytes: 5000 })).rejects.toMatchObject({ code: 'too-large' });
    expect((r as HttpResponse & { cancelled(): boolean }).cancelled()).toBe(true);
    await expect(downloadFile(CONN, url, async () => res(200, new Uint8Array(10_000)), { maxBytes: 5000 })).rejects.toMatchObject({ code: 'too-large' });
  });

  it('detects a connection that closed early', async () => {
    await expect(downloadFile(CONN, url, async () => res(200, bytes.subarray(0, 400), { 'content-length': '1000' }, 200), { maxBytes: 5000 })).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('can be cancelled mid-download', async () => {
    const ctl = new AbortController();
    const p = downloadFile(CONN, url, async () => res(200, bytes, { 'content-length': '1000' }, 100), { maxBytes: 5000, signal: ctl.signal, onProgress: (n) => n >= 300 && ctl.abort() });
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('cancel interrupts a download whose read is stalled', async () => {
    const ctl = new AbortController();
    let cancelled = false;
    let reads = 0;
    const r: HttpResponse = {
      status: 200,
      headers: { get: (k) => (k === 'content-length' ? '1000' : null) },
      text: async () => '',
      arrayBuffer: async () => new ArrayBuffer(0),
      body: {
        getReader: () => ({
          read: () => (reads++ === 0 ? Promise.resolve({ done: false, value: new Uint8Array(100) }) : new Promise(() => {})),
          cancel: async () => {
            cancelled = true;
          },
        }),
      },
    };
    const p = downloadFile(CONN, url, async () => r, { maxBytes: 5000, signal: ctl.signal, onProgress: () => setTimeout(() => ctl.abort(), 5) });
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
    expect(cancelled).toBe(true);
  });

  it('refuses unsafe URLs and maps HTTP errors', async () => {
    await expect(downloadFile(CONN, 'http://evil.example.com/a.cbz', async () => res(200, bytes), { maxBytes: 5000 })).rejects.toMatchObject({ code: 'blocked' });
    await expect(downloadFile(CONN, url, async () => res(401, ''), { maxBytes: 5000 })).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('does not send credentials to a cross-origin file host', async () => {
    let auth: string | undefined;
    await downloadFile(CONN, 'https://files.example.com/a.cbz', async (_u, init) => ((auth = init.headers.Authorization), res(200, bytes)), { maxBytes: 5000 });
    expect(auth).toBeUndefined();
  });
});
