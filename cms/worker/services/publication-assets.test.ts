import { DatabaseSync } from 'node:sqlite';
import { expect, test, vi } from 'vitest';
import type { Database } from '../repositories/content-drafts';
import type { MediaBucket } from '../routes/media';
import { sha256 } from './media-files';
import { buildPublicationAssets } from './publication-assets';

test('migration carries checked media identities without sending attachment bytes', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE media_uploads (id TEXT PRIMARY KEY, asset_json TEXT);
    CREATE TABLE wordpress_media_objects (asset_id TEXT PRIMARY KEY, sha256 TEXT, state TEXT);`);
  const db = { prepare: (sql: string) => ({ bind: (...params: string[]) => ({
    async first() { return sqlite.prepare(sql).get(...params) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...params) }; },
  }) }) } as unknown as Database;
  const confirmedId = `asset_${'a'.repeat(32)}`;
  const newId = `asset_${'b'.repeat(32)}`;
  const confirmedHash = 'c'.repeat(64);
  const body = new Uint8Array([1, 2, 3]);
  const newHash = await sha256(body.buffer);
  const record = (id: string, hash: string) => JSON.stringify({ id, original: {
    mimeType: 'application/pdf', sha256: hash, sizeBytes: body.length,
    storageKey: `originals/${hash.slice(0, 2)}/${hash}.pdf`,
  } });
  sqlite.prepare('INSERT INTO media_uploads VALUES (?, ?), (?, ?)').run(
    confirmedId, record(confirmedId, confirmedHash), newId, record(newId, newHash),
  );
  sqlite.prepare("INSERT INTO wordpress_media_objects VALUES (?, ?, 'confirmed')").run(confirmedId, confirmedHash);
  const get = vi.fn(async () => ({ size: body.length, body: new Blob([body]).stream() }));
  const originalKey = `originals/cc/${confirmedHash}.pdf`;
  const list = vi.fn<NonNullable<MediaBucket['list']>>()
    .mockResolvedValueOnce({ objects: [], truncated: true, cursor: 'next' })
    .mockResolvedValueOnce({ objects: [{ key: originalKey, size: 3 }], truncated: false });
  const media = { get, list } as unknown as MediaBucket;
  try {
    const ids = new Set([confirmedId, newId]);
    await expect(buildPublicationAssets(db, media, ids, 'migration')).resolves.toEqual({
      reusedAssets: [{ id: confirmedId, extension: 'pdf', sha256: confirmedHash, sizeBytes: 3 }],
      assets: [],
      publicationMedia: [{ id: newId, extension: 'pdf', sha256: newHash, sizeBytes: 3 }],
    });
    expect(get).toHaveBeenCalledExactlyOnceWith(`originals/${newHash.slice(0, 2)}/${newHash}.pdf`);
    expect(list.mock.calls).toEqual([[{ prefix: 'originals/', cursor: undefined }], [{ prefix: 'originals/', cursor: 'next' }]]);
    list.mockResolvedValueOnce({ objects: [], truncated: false });
    await expect(buildPublicationAssets(db, media, new Set([confirmedId]), 'migration'))
      .rejects.toThrow('missing_registered_migration_media');
    list.mockResolvedValueOnce({ objects: [{ key: originalKey, size: 4 }], truncated: false });
    await expect(buildPublicationAssets(db, media, new Set([confirmedId]), 'migration'))
      .rejects.toThrow('invalid_registered_migration_media');
    expect(get).toHaveBeenCalledTimes(1);
    await expect(buildPublicationAssets(db, media, new Set([confirmedId]), 'staging'))
      .rejects.toThrow('invalid_blog_asset');
    expect(get).toHaveBeenLastCalledWith(`originals/cc/${confirmedHash}.pdf`);
    sqlite.prepare('UPDATE media_uploads SET asset_json = ? WHERE id = ?').run(record(confirmedId, newHash), confirmedId);
    await expect(buildPublicationAssets(db, media, new Set([confirmedId]), 'migration'))
      .rejects.toThrow('invalid_registered_migration_media');
    expect(get).toHaveBeenCalledTimes(2);
    const listed = list.mock.calls.length;
    await expect(buildPublicationAssets(db, media, new Set([newId]), 'migration', true))
      .resolves.toMatchObject({ publicationMedia: [{ id: newId, sha256: newHash }] });
    expect(list).toHaveBeenCalledTimes(listed);
    get.mockResolvedValueOnce({ size: 3, body: new Blob(['bad']).stream() });
    await expect(buildPublicationAssets(db, media, new Set([newId]), 'migration', true))
      .rejects.toThrow('invalid_blog_asset');
  } finally {
    sqlite.close();
  }
});
