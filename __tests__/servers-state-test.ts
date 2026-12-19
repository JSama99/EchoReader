import { newServerRecord, isServerRecord, serverKey, withDefaultPath } from '@/domain/opds/servers';
import { parseConnection } from '@/services/secrets.native-shared';
import { initialState, migrate, reduce, type ReaderState } from '@/state/model';
import type { LocalPublication } from '@/domain/library';

const pub = (id: string): LocalPublication => ({
  id,
  title: id,
  format: 'cbz',
  direction: 'ltr',
  importedAt: '2026-01-01T00:00:00.000Z',
  coverPage: 0,
  sizeBytes: 10,
  pages: [{ id: 'p0001', file: 'page-0001.jpg', width: 100, height: 150 }],
});

const server = newServerRecord({ id: 's1', name: ' Home ', kind: 'komga', url: 'http://192.168.1.20:25600/opds/v1.2/catalog', auth: 'basic', now: 5 });

describe('server records', () => {
  it('stores only display data: never the full address or credentials', () => {
    expect(server).toEqual({ id: 's1', name: 'Home', kind: 'komga', host: '192.168.1.20:25600', auth: 'basic', addedAt: 5 });
    expect(JSON.stringify(server)).not.toMatch(/opds|password/i);
  });
  it('falls back to the host for a blank name and clips long names', () => {
    expect(newServerRecord({ id: 'x', name: '  ', kind: 'opds', url: 'https://c.example.com/opds', auth: 'none', now: 1 }).name).toBe('c.example.com');
    expect(newServerRecord({ id: 'x', name: 'n'.repeat(200), kind: 'opds', url: 'https://c.example.com', auth: 'none', now: 1 }).name).toHaveLength(60);
  });
  it('adds the Komga catalog path only when the reader gave a bare server address', () => {
    expect(withDefaultPath('komga', 'http://nas:25600')).toBe('http://nas:25600/opds/v1.2/catalog');
    expect(withDefaultPath('komga', 'http://nas:25600/opds/v2/catalog')).toBe('http://nas:25600/opds/v2/catalog');
    expect(withDefaultPath('kavita', 'http://nas:5000')).toBe('http://nas:5000');
    expect(withDefaultPath('opds', 'https://x.example.com')).toBe('https://x.example.com');
  });
  it('validates stored records', () => {
    expect(isServerRecord(server)).toBe(true);
    expect(isServerRecord({ ...server, kind: 'plex' })).toBe(false);
    expect(isServerRecord({ ...server, auth: 'oauth' })).toBe(false);
    expect(isServerRecord(null)).toBe(false);
    expect(isServerRecord('s1')).toBe(false);
  });
});

describe('server reducers', () => {
  const add = (s: ReaderState) => reduce(s, { type: 'addServer', server });

  it('adds, ignores duplicates, renames, and ignores blank names', () => {
    let s = add(initialState);
    expect(s.servers).toHaveLength(1);
    expect(add(s).servers).toHaveLength(1);
    s = reduce(s, { type: 'renameServer', id: 's1', name: '  NAS ' });
    expect(s.servers[0].name).toBe('NAS');
    expect(reduce(s, { type: 'renameServer', id: 's1', name: '   ' }).servers[0].name).toBe('NAS');
  });

  it('caps the number of servers', () => {
    let s = initialState;
    for (let i = 0; i < 30; i++) s = reduce(s, { type: 'addServer', server: { ...server, id: `s${i}` } });
    expect(s.servers).toHaveLength(20);
  });

  it('removing a server drops its import mappings but keeps the comics', () => {
    let s = add(initialState);
    s = reduce(s, { type: 'addPublication', publication: pub('a') });
    s = reduce(s, { type: 'recordServerImport', serverId: 's1', entryId: 'e1', publicationId: 'a' });
    s = reduce(s, { type: 'recordServerImport', serverId: 's2', entryId: 'e1', publicationId: 'b' });
    expect(s.serverImports[serverKey('s1', 'e1')]).toBe('a');
    s = reduce(s, { type: 'removeServer', id: 's1' });
    expect(s.servers).toHaveLength(0);
    expect(s.serverImports).toEqual({ [serverKey('s2', 'e1')]: 'b' });
    expect(s.library.map((p) => p.id)).toEqual(['a']);
  });

  it('server id prefixes never collide (s1 vs s10)', () => {
    let s = reduce(initialState, { type: 'recordServerImport', serverId: 's10', entryId: 'e', publicationId: 'x' });
    s = reduce(s, { type: 'removeServer', id: 's1' });
    expect(Object.keys(s.serverImports)).toEqual(['s10|e']);
  });

  it('removing an imported comic frees it to be downloaded again', () => {
    let s = reduce(initialState, { type: 'addPublication', publication: pub('a') });
    s = reduce(s, { type: 'recordServerImport', serverId: 's1', entryId: 'e1', publicationId: 'a' });
    s = reduce(s, { type: 'removePublication', id: 'a' });
    expect(s.serverImports).toEqual({});
  });

  it('erase clears servers and mappings', () => {
    let s = add(initialState);
    s = reduce(s, { type: 'recordServerImport', serverId: 's1', entryId: 'e1', publicationId: 'a' });
    const erased = reduce(s, { type: 'eraseAll' });
    expect(erased.servers).toEqual([]);
    expect(erased.serverImports).toEqual({});
  });
});

describe('migration', () => {
  it('old saved state gets empty server fields', () => {
    const { servers: _s, serverImports: _i, ...old } = initialState;
    const s = migrate(old);
    expect(s.servers).toEqual([]);
    expect(s.serverImports).toEqual({});
  });
  it('drops malformed server entries and non-object mappings', () => {
    const s = migrate({ ...initialState, servers: [server, { id: 1 }, null], serverImports: ['x'] });
    expect(s.servers).toEqual([server]);
    expect(s.serverImports).toEqual({});
    expect(migrate({ ...initialState, servers: 'nope' }).servers).toEqual([]);
  });
});

describe('stored connection blobs', () => {
  it('round-trips both credential kinds', () => {
    expect(parseConnection(JSON.stringify({ url: 'http://a', creds: { kind: 'none' } }))).toEqual({ url: 'http://a', creds: { kind: 'none' } });
    expect(parseConnection(JSON.stringify({ url: 'http://a', creds: { kind: 'basic', username: 'u', password: 'p', extra: 1 } }))).toEqual({ url: 'http://a', creds: { kind: 'basic', username: 'u', password: 'p' } });
  });
  it('rejects anything malformed instead of throwing', () => {
    for (const raw of ['', 'nope', '{}', '{"url":1}', '{"url":"x"}', '{"url":"x","creds":{"kind":"basic","username":1}}', '{"url":"x","creds":{"kind":"token"}}']) expect(parseConnection(raw)).toBeNull();
  });
});
