import { readFile, readdir } from 'node:fs/promises';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { unstable_splitSqlQuery } from 'wrangler';
import { emptyBlogDraft } from '../../src/features/blog/draft';
import { createWorkerFixture } from '../../src/testing/fixtures';
import type { MediaBucket } from '../routes/media';
import { HostedStaging } from './hosted-staging';
import { linkImportedRoute } from './imported-routes';
import { cancelUnqueuedMigrationPublication, queueMigrationPublication } from './migration-publication-batch';
import { buildPublicationManifest } from './publication-manifest';
import { PublicationService } from './publication';
import { digest, importWordpressArticles } from './wordpress-import';

let fixture: Awaited<ReturnType<typeof createWorkerFixture>>;
let media: MediaBucket;
let contentIds: string[];
type ImportedRow = { source_id: number; row_sha256: string; content_id: string };
type PublishedRow = { content_id: string; revision_id: string };

beforeEach(async () => {
  fixture = await createWorkerFixture();
  const dir = new URL('../../migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter(name => name.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(file, dir), 'utf8');
    await fixture.db.batch(unstable_splitSqlQuery(sql).map(statement => fixture.db.prepare(statement)));
  }
  media = await fixture.runtime.getR2Bucket('MEDIA') as unknown as MediaBucket;
  const rows = ['publish', 'publish', 'publish', 'private'].map((status, index) => {
    const id = 900100 + index;
    const slug = `initial-${id}`;
    const raw = { id, sourceStatus: status, content: 'original' };
    return {
      legacyId: id, type: 'blog', publish: false, issues: [],
      source: { raw, recordHash: digest(JSON.stringify(raw)), status, published: '2016/02/29', path: `/${slug}/` },
      candidate: { ...emptyBlogDraft(), title: '移行対象', slug, categoryId: '1' },
    };
  });
  const bytes = JSON.stringify({ schemaVersion: 'wordpress-combined-preflight/v1', summary: { total: rows.length }, rows });
  await importWordpressArticles({ db: fixture.db, bytes, expectedHash: digest(bytes), apply: true, limit: rows.length });
  const ledger: ImportedRow[] = (await fixture.db.prepare('SELECT * FROM wordpress_article_imports ORDER BY source_id')
    .all<ImportedRow>()).results;
  for (const row of ledger.slice(0, 3)) await linkImportedRoute(fixture.db, row.source_id, row.row_sha256, true);
  contentIds = ledger.map(row => row.content_id);
});
afterEach(async () => { await fixture?.dispose(); });

function normalRequest(contentId: string) {
  return { actor: 'editor', operationId: crypto.randomUUID(), contentId, expectedVersion: 1, expectedPublicationVersion: 0 };
}
async function published(): Promise<PublishedRow[]> {
  return (await fixture.db.prepare('SELECT content_id, revision_id FROM active_publications ORDER BY content_id').all()).results;
}

test('a verified migration batch retains existing publications and settles every new revision once', async () => {
  const service = new PublicationService(fixture.db);
  const existing = await service.prepare(normalRequest(contentIds[0]), true);
  await service.deliver(existing.id, {
    deploy: async delivery => ({ ...delivery, status: 'succeeded', receipt: 'existing release' }),
    inspect: async () => ({ status: 'unknown' }),
  });
  const initial = (await published())[0];

  const id = crypto.randomUUID();
  await expect(queueMigrationPublication(fixture.db, media, id, 3, 2)).resolves.toMatchObject({ operationId: id, added: 2 });
  expect(await published()).toEqual([initial]);
  await expect(service.prepare(normalRequest(contentIds[2]), true)).rejects.toThrow();
  await expect(cancelUnqueuedMigrationPublication(fixture.db, id)).resolves.toEqual({ canceled: false });

  const releaseHash = 'a'.repeat(64);
  let live = false;
  const hosted = new HostedStaging({
    PUBLICATION_TARGET: 'migration', DB: fixture.db, MEDIA: media,
    STAGING_SITE_ACCESS_ID: 'test', STAGING_SITE_ACCESS_SECRET: 'test',
  }, async () => Response.json({ releaseId: live ? id + '-1' : 'wrong', hash: releaseHash }));
  const claim = (await hosted.claim())!;
  expect(claim.manifest.blogs.map((blog: { imported: { contentId: string } }) => blog.imported.contentId).sort())
    .toEqual(contentIds.slice(0, 3).sort());
  const report = { ...claim, versionId: crypto.randomUUID(), deploymentId: crypto.randomUUID(), releaseHash };
  expect(await hosted.report('activate', report)).toBe(true);
  expect(await hosted.report('activate', report)).toBe(false);
  expect(await hosted.report('succeed', report)).toBe(false);
  expect(await published()).toEqual([initial]);
  live = true;
  expect(await hosted.report('succeed', report)).toBe(true);
  await hosted.reconcile();
  await hosted.reconcile();
  const result = await published();
  expect(result).toContainEqual(initial);
  expect(result.map(row => row.content_id).sort()).toEqual(contentIds.slice(0, 3).sort());
  expect(await service.history(contentIds[2])).toHaveLength(1);
  const later = await buildPublicationManifest(fixture.db, media, claim.manifest.delivery, 'migration');
  expect(later.blogs).toHaveLength(3);
});

test('an interrupted batch before queueing can release the publication lock', async () => {
  const id = crypto.randomUUID();
  await expect(queueMigrationPublication(fixture.db, {
    ...media, put: async () => { throw Error('network interrupted'); },
  }, id, 3, 3)).rejects.toThrow('network interrupted');
  expect(await published()).toEqual([]);
  expect(await cancelUnqueuedMigrationPublication(fixture.db, id)).toEqual({ canceled: true });
  expect(await cancelUnqueuedMigrationPublication(fixture.db, id)).toEqual({ canceled: false });
  const service = new PublicationService(fixture.db);
  expect((await service.retry(id)).state).toBe('failed');
  expect((await service.prepare(normalRequest(contentIds[0]), true)).state).toBe('ready');
});
