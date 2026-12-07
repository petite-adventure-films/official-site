import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import site from '../../../astro/worker/migration-site';
import type { Database } from '../repositories/content-drafts';
import { publicationMediaIndexPath, publicationMediaVersion } from '../../../packages/content-schema/publication-media';
import { HostedStaging } from './hosted-staging';
import { sha256 } from './media-files';

test('candidate files are private until activation, then survive receipt retries and rollback', async () => {
  const sql = new DatabaseSync(':memory:');
  try {
    sql.exec('PRAGMA foreign_keys=ON; CREATE TABLE publication_operations(id TEXT PRIMARY KEY, attempt INTEGER, content_hash TEXT, state TEXT);');
    for (const file of ['0009_media_uploads.sql', '0010_hosted_staging_jobs.sql', '0023_publication_media.sql'])
      sql.exec(readFileSync(new URL('../../migrations/' + file, import.meta.url), 'utf8'));
    sql.exec('CREATE TABLE wordpress_media_objects (asset_id TEXT PRIMARY KEY, sha256 TEXT, state TEXT);');
    const db = { prepare: (query: string) => ({ bind: (...params: string[]) => ({
      async first() { return sql.prepare(query).get(...params) ?? null; },
      async run() { return sql.prepare(query).run(...params); },
    }) }) } as unknown as Database;
    const operationId = crypto.randomUUID(), versionId = crypto.randomUUID();
    const deploymentId = crypto.randomUUID(), releaseHash = 'f'.repeat(64), hash = 'a'.repeat(64);
    const ids = ['a', 'b', 'c'].map(letter => 'asset_' + letter.repeat(32));
    const media = await Promise.all(ids.map(async (id, index) => {
      const extension = index === 1 ? 'pdf' : 'png';
      const bytes = new TextEncoder().encode('test original ' + index).buffer;
      const checksum = await sha256(bytes);
      const storageKey = `originals/${checksum.slice(0, 2)}/${checksum}.${extension}`;
      const mimeType = extension === 'pdf' ? 'application/pdf' : 'image/png';
      const original = { storageKey, mimeType, sizeBytes: bytes.byteLength, sha256: checksum };
      sql.prepare('INSERT INTO media_uploads VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id, 'author', crypto.randomUUID(), '{}', '2026-12-07', 0, JSON.stringify({ id, original }),
      );
      return { id, extension, sha256: checksum, sizeBytes: bytes.byteLength, storageKey, bytes };
    }));
    const publicationMedia = media.slice(0, 2).map(({ id, extension, sha256, sizeBytes }) => ({ id, extension, sha256, sizeBytes }));
    sql.prepare("INSERT INTO publication_operations VALUES (?, 1, ?, 'delivering')").run(operationId, hash);
    let liveRelease = 'prior';
    let frozenCandidate: ArrayBuffer;
    const coordinator = new HostedStaging({
      DB: db, PUBLICATION_TARGET: 'migration',
      MEDIA: {
        put: async (_key, bytes) => { frozenCandidate = bytes; },
        get: async () => ({ size: frozenCandidate.byteLength, body: new Blob([frozenCandidate]).stream() }),
      },
    }, async () => Response.json({ releaseId: liveRelease, hash: releaseHash, publicationMediaVersion }));
    const queued = await coordinator.fetch(new Request('https://internal/deploy', {
      method: 'POST',
      body: JSON.stringify({ delivery: { operationId, attempt: 1, hash, payload: { type: 'blog' } }, publicationMedia }),
    }));
    expect(queued.ok).toBe(true);
    const claim = await coordinator.claim();
    expect(claim?.manifest.publicationMedia).toEqual(publicationMedia);
    const report = { operationId, attempt: 1, hash, token: claim?.token, versionId, releaseHash, deploymentId };
    expect(await coordinator.report('activate', report)).toBe(true);

    let activeIndex: Record<string, string> = {};
    const env = {
      DB: db as unknown as Parameters<typeof site.fetch>[1]['DB'],
      MEDIA: { get: async (key: string) => {
        const object = media.find(asset => asset.storageKey === key);
        return object ? { size: object.sizeBytes, arrayBuffer: async () => object.bytes } : null;
      } },
      ASSETS: { fetch: async (request: Request) => new URL(request.url).pathname === publicationMediaIndexPath
        ? Response.json(activeIndex) : new Response(null, { status: 404 }) },
    };
    const serve = (asset: typeof media[number], method = 'GET') => site.fetch(new Request(
      `https://migration.test/__cms-media/${asset.id}.${asset.extension}`, { method },
    ), env);

    expect((await serve(media[0])).status).toBe(404);
    expect(await coordinator.report('succeed', report)).toBe(false);
    expect(sql.prepare('SELECT * FROM publication_media').all()).toHaveLength(0);

    liveRelease = operationId + '-1';
    activeIndex = Object.fromEntries(publicationMedia.map(asset => [asset.id, asset.sha256]));
    expect(await (await serve(media[0])).arrayBuffer()).toEqual(media[0].bytes);
    expect((await serve(media[1], 'HEAD')).headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect((await serve(media[2])).status).toBe(404);
    expect((await site.fetch(new Request('https://migration.test' + publicationMediaIndexPath), env)).status).toBe(404);

    expect(await coordinator.report('succeed', report)).toBe(true);
    expect(await coordinator.report('succeed', report)).toBe(true);
    activeIndex = {};
    for (const asset of media.slice(0, 2))
      expect(await (await serve(asset)).arrayBuffer()).toEqual(asset.bytes);
    expect((await serve(media[2])).status).toBe(404);
  } finally {
    sql.close();
  }
});
