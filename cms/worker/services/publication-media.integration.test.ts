import { displayMedia } from './display-media';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import site from '../../../astro/worker/migration-site';
import type { Database } from '../repositories/content-drafts';
import { mediaIndex, publicationMediaIndexPath, publicationMediaVersion } from '../../../packages/content-schema/publication-media';
import { HostedStaging } from './hosted-staging';
import { sha256 } from './media-files';

test('candidate files are private until activation, then survive receipt retries and rollback', async () => {
  const sql = new DatabaseSync(':memory:');
  try {
    sql.exec('PRAGMA foreign_keys=ON; CREATE TABLE publication_operations(id TEXT PRIMARY KEY, attempt INTEGER, content_hash TEXT, state TEXT);');
    for (const file of ['0009_media_uploads.sql', '0010_hosted_staging_jobs.sql', '0023_publication_media.sql', '0024_publication_display.sql'])
      sql.exec(readFileSync(new URL('../../migrations/' + file, import.meta.url), 'utf8'));
    sql.exec('CREATE TABLE wordpress_media_objects (asset_id TEXT PRIMARY KEY, sha256 TEXT, state TEXT);');
    const db = { prepare: (query: string) => ({ bind: (...params: string[]) => ({
      async first() { return sql.prepare(query).get(...params) ?? null; },
      async run() { return sql.prepare(query).run(...params); },
    }) }) } as unknown as Database;
    const operationId = crypto.randomUUID(), versionId = crypto.randomUUID();
    const deploymentId = crypto.randomUUID(), releaseHash = 'f'.repeat(64), hash = 'a'.repeat(64);
    const ids = ['a', 'b', 'c'].map(letter => 'asset_' + letter.repeat(32));
    // The private registration intentionally shares its bytes and R2 key with the public WebP.
    const media = await Promise.all(ids.map(async (id, index) => {
      const extension = index === 1 ? 'pdf' : 'webp';
      const bytes = new TextEncoder().encode('test original '.repeat(10) + extension).buffer;
      const checksum = await sha256(bytes);
      const storageKey = `originals/${checksum.slice(0, 2)}/${checksum}.${extension}`;
      const mimeType = extension === 'pdf' ? 'application/pdf' : 'image/webp';
      const original = { storageKey, mimeType, sizeBytes: bytes.byteLength, sha256: checksum };
      sql.prepare('INSERT INTO media_uploads VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id, 'author', crypto.randomUUID(), '{"displayVersion":1}', '2026-12-07', 0, JSON.stringify({ id, original, renditions: [] }),
      );
      return { id, extension, sha256: checksum, sizeBytes: bytes.byteLength, storageKey, bytes };
    }));
    const publicationMedia = media.slice(0, 2).map(({ id, extension, sha256, sizeBytes }) => ({ id, extension, sha256, sizeBytes }));
    sql.prepare("INSERT INTO publication_operations VALUES (?, 1, ?, 'delivering')").run(operationId, hash);
    let liveRelease = 'prior';
    let displayHash: string | undefined;
    let archived = new ArrayBuffer(0);
    let frozenCandidate: ArrayBuffer;
    const coordinator = new HostedStaging({
      DB: db, PUBLICATION_TARGET: 'migration',
      MEDIA: {
        put: async (_key, bytes) => { frozenCandidate = bytes; },
        get: async key => {
          const data = key === 'publication-artifacts/v1/blobs/' + displayHash ? archived : frozenCandidate;
          return { size: data.byteLength, body: new Blob([data]).stream() };
        },
      },
    }, async () => Response.json({ releaseId: liveRelease, hash: releaseHash, publicationMediaVersion, displayHash }));
    const queued = await coordinator.fetch(new Request('https://internal/deploy', {
      method: 'POST',
      body: JSON.stringify({ delivery: { operationId, attempt: 1, hash, payload: { type: 'blog' } }, publicationMedia }),
    }));
    expect(queued.ok).toBe(true);
    const claim = await coordinator.claim();
    expect(claim?.manifest.publicationMedia).toEqual(publicationMedia);
    if (!claim?.token) throw Error('claim missing');
    const rendition = Uint8Array.from(Buffer.from('UklGRjAAAABXRUJQVlA4TCQAAAAvv8NPAAfQ/wLXvf8BAUnS//9hRP8z/vOf//znP//5z3/+fwA=', 'base64')).buffer;
    const digest = await sha256(rendition);
    const bucket = new Map(media.map(item => [item.storageKey, item.bytes]));
    const transfer = (id: string, token: string, body?: ArrayBuffer) =>
      displayMedia(new Request('https://internal/display/' + id, {
        headers: { 'X-Claim': token }, method: body ? 'PUT' : 'GET', body,
      }), { DB: db, MEDIA: {
        get: async key => {
          const value = bucket.get(key);
          return value ? { size: value.byteLength, body: new Blob([value]).stream() } : null;
        },
        put: async (key, value) => { bucket.set(key, value); },
      } }, id);
    expect((await transfer(ids[0], 'wrong', rendition)).status).toBe(403);
    expect((await transfer(ids[2], claim.token, rendition)).status).toBe(403);
    // New uploads already contain the final WebP. Only legacy requests opt into resizing.
    const setRequest = sql.prepare('UPDATE media_uploads SET request_json=? WHERE id=?');
    setRequest.run('{}', ids[0]);
    expect((await transfer(ids[0], claim.token)).status).toBe(204);
    expect((await transfer(ids[0], claim.token, rendition)).status).toBe(403);
    setRequest.run('{"displayVersion":1}', ids[0]);
    expect(await (await transfer(ids[0], claim.token)).arrayBuffer()).toEqual(media[0].bytes);
    expect(await (await transfer(ids[0], claim.token, rendition)).json()).toEqual({ sha256: digest });
    expect(await (await transfer(ids[0], claim.token)).json()).toEqual({ sha256: digest });
    const report = { operationId, attempt: 1, hash, token: claim?.token, versionId, releaseHash, deploymentId };
    expect(await coordinator.report('activate', report)).toBe(true);

    let activeIndex: Record<string, string> = {};
    const env = {
      DB: db as unknown as Parameters<typeof site.fetch>[1]['DB'],
      MEDIA: { get: async (key: string) => {
        const object = bucket.get(key);
        return object ? { size: object.byteLength, arrayBuffer: async () => object } : null;
      } },
      ASSETS: { fetch: async (request: Request) => new URL(request.url).pathname === publicationMediaIndexPath
        ? Response.json(activeIndex) : new Response(null, { status: 404 }) },
    };
    const serve = (asset: typeof media[number], method = 'GET') => site.fetch(new Request(
      `https://migration.test/__cms-media/${asset.id}.${asset.extension}`, { method },
    ), env);

    const display = (hash = digest) => site.fetch(new Request(
      `https://migration.test/__cms-media/${ids[0]}.${hash}.webp`), env);
    expect((await display()).status).toBe(404);
    expect((await serve(media[0])).status).toBe(404);
    expect(await coordinator.report('succeed', report)).toBe(false);
    expect(sql.prepare('SELECT * FROM publication_media').all()).toHaveLength(0);

    liveRelease = operationId + '-1';
    activeIndex = mediaIndex(publicationMedia);
    // A cached rendition from an interrupted build is not a grant.
    expect((await display()).status).toBe(404);
    expect((await serve(media[0])).status).toBe(200);
    activeIndex = mediaIndex(publicationMedia, { [ids[0]]: 'b'.repeat(64) });
    expect((await display()).status).toBe(404);
    const approved = { [ids[0]]: digest };
    activeIndex = mediaIndex(publicationMedia, approved);
    const encoded = new TextEncoder().encode(JSON.stringify(approved)).buffer;
    displayHash = await sha256(encoded);
    expect(await coordinator.report('succeed', report)).toBe(false);
    expect(sql.prepare('SELECT * FROM publication_media').all()).toHaveLength(0);
    archived = new TextEncoder().encode(JSON.stringify({ [ids[0]]: 'b'.repeat(64) })).buffer;
    displayHash = await sha256(archived);
    expect(await coordinator.report('succeed', report)).toBe(false);
    expect(sql.prepare('SELECT * FROM publication_media').all()).toHaveLength(0);
    archived = encoded;
    displayHash = await sha256(encoded);
    expect((await display('0'.repeat(64))).status).toBe(404);
    expect(await (await display()).arrayBuffer()).toEqual(rendition);
    expect(await (await serve(media[0])).arrayBuffer()).toEqual(media[0].bytes);
    expect((await serve(media[1], 'HEAD')).headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect((await serve(media[2])).status).toBe(404);
    expect((await site.fetch(new Request('https://migration.test' + publicationMediaIndexPath), env)).status).toBe(404);

    expect(await coordinator.report('succeed', report)).toBe(true);
    expect(await coordinator.report('succeed', report)).toBe(true);
    expect(sql.prepare('SELECT display_sha256 FROM publication_media WHERE asset_id=?').get(ids[0]))
      .toMatchObject({ display_sha256: digest });
    activeIndex = {};
    expect(await (await display()).arrayBuffer()).toEqual(rendition);
    expect(media[2].storageKey).toBe(media[0].storageKey);
    expect((await serve(media[2], 'HEAD')).status).toBe(404);
    const original = media[0];
    bucket.delete(original.storageKey);
    expect((await serve(original)).status).toBe(503);
    bucket.set(original.storageKey, new ArrayBuffer(original.sizeBytes));
    const corrupt = await serve(original);
    expect(corrupt.status).toBe(503);
    expect(corrupt.headers.get('Cache-Control')).toBe('no-store');
    expect((await corrupt.arrayBuffer()).byteLength).toBe(0);
    bucket.set(original.storageKey, original.bytes);
    expect(await (await serve(original)).arrayBuffer()).toEqual(original.bytes);
    expect((await serve(media[2])).status).toBe(404);
    // A stored-image-only grant must never expose a later rendition.
    sql.prepare('UPDATE publication_media SET display_sha256=NULL WHERE asset_id=?').run(ids[0]);
    expect((await display()).status).toBe(404);
    for (const asset of media.slice(0, 2))
      expect(await (await serve(asset)).arrayBuffer()).toEqual(asset.bytes);
    expect((await serve(media[2])).status).toBe(404);
  } finally {
    sql.close();
  }
});
