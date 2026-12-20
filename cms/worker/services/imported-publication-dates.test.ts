import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, writeFile, rm, readFile, readdir } from 'node:fs/promises';
import { unstable_splitSqlQuery } from 'wrangler';
import { beforeEach, afterEach, expect, test } from 'vitest';
import { createWorkerFixture } from '../../src/testing/fixtures';
import { emptyDraft } from '../../src/features/events/draft';
import { emptyBlogDraft } from '../../src/features/blog/draft';
import { emptyArticleDraft, type ContentType } from '../../src/features/articles/draft';
import { ContentDraftRepository } from '../repositories/content-drafts';
import { PublicationService, type Delivery } from './publication';
import { buildPublicationManifest } from './publication-manifest';
import { importedPublicationDates } from './imported-publication-dates';
import { exportPublishedEvents } from './publication-export';
import { parseCmsEvents } from '../../../site/src/lib/cms-events';
import { publication } from '../routes/publication';

let fixture: Awaited<ReturnType<typeof createWorkerFixture>>;
let sequence: number;
beforeEach(async () => {
  fixture = await createWorkerFixture('local'); sequence = 900000;
  for (const name of (await readdir(new URL('../../migrations/', import.meta.url))).filter(n => n.endsWith('.sql')).sort()) {
    await fixture.db.batch(unstable_splitSqlQuery(await readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8')).map(s => fixture.db.prepare(s)));
  }
  await fixture.db.prepare('INSERT INTO wordpress_import_reports VALUES (?, ?, ?)').bind('a'.repeat(64), '{}', '2026-12-01').run();
});
afterEach(async () => { await fixture?.dispose(); });
async function imported(type: ContentType, status = 'publish', published: unknown = '2016/02/29') {
  const id = crypto.randomUUID(); const sourceId = ++sequence;
  const category = await fixture.db.prepare('SELECT id FROM blog_categories LIMIT 1').first<{ id: string }>();
  const base = type === 'event' ? { ...emptyDraft(), startDate: '2026/12/30', venue: '会場' }
    : type === 'blog' ? { ...emptyBlogDraft(), categoryId: category!.id }
    : { ...emptyArticleDraft(type), ...(type === 'video' ? { youtubeId: 'abcdefghijk' } : {}) };
  const payload = { ...base, title: `Synthetic ${type}`, slug: `imported-${sourceId}` };
  const row = { legacyId: sourceId, type, publish: false, candidate: payload, source: { status, published } };
  await fixture.db.prepare('INSERT INTO wordpress_article_imports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(sourceId, 'b'.repeat(64), 'c'.repeat(64), 'a'.repeat(64), id, status, type, JSON.stringify(row), '2026-12-01T00:00:00.000Z').run();
  return { id, payload };
}
async function publish(id: string, version = 1, publicationVersion = 0) {
  const service = new PublicationService(fixture.db);
  const op = await service.prepare({ actor: 'test', contentId: id, operationId: crypto.randomUUID(), expectedVersion: version, expectedPublicationVersion: publicationVersion }, true);
  let manifest: Awaited<ReturnType<typeof buildPublicationManifest>> | undefined;
  const result = await service.deliver(op.id, { supportsLocalBlog: true,
    deploy: async (delivery: Delivery) => {
      manifest = await buildPublicationManifest(fixture.db, undefined, delivery);
      return { status: 'succeeded', operationId: delivery.operationId, attempt: delivery.attempt, hash: delivery.hash, receipt: 'test-only' };
    }, inspect: async () => ({ status: 'unknown' }),
  });
  expect(result.state).toBe('succeeded');
  return manifest!;
}

test('CMS search orders active articles by original publication date, then unpublished drafts', async () => {
  const drafts = new ContentDraftRepository(fixture.db);
  const newer = await imported('news', 'publish', '2020/01/01');
  const older = await imported('news', 'publish', '2019/12/31');
  const unpublished = await imported('news', 'publish', '2021/01/01');
  await publish(newer.id);
  await publish(older.id);
  const result = await drafts.list(1, 'Synthetic', 'news');
  expect(result.items.map(item => [item?.id, item?.published])).toEqual([
    [newer.id, true], [older.id, true], [unpublished.id, false],
  ]);
});

test('all five types keep original dates in candidates and current snapshots through republication', async () => {
  const drafts = new ContentDraftRepository(fixture.db);
  let lastManifest: Awaited<ReturnType<typeof buildPublicationManifest>>;
  for (const type of ['event', 'blog', 'news', 'pressCoverage', 'video'] as const) {
    const item = await imported(type);
    const first = await publish(item.id);
    const dates = [...first.snapshot.events, ...first.blogs, ...first.articles].map(x => x.publishedAt);
    expect(dates.every(d => d === '2016-02-29T00:00:00.000Z')).toBe(true);
    await drafts.save({ actor: 'test', operationId: crypto.randomUUID(), type, target: { id: item.id, expectedVersion: 1 }, payload: { ...item.payload, title: 'Changed' } });
    const second = await publish(item.id, 2, 1); lastManifest = second;
    expect([...second.snapshot.events, ...second.blogs, ...second.articles].every(x => x.publishedAt === '2016-02-29T00:00:00.000Z')).toBe(true);
    const history = await new PublicationService(fixture.db).history(item.id);
    expect(history).toHaveLength(2);
    expect(history.every(h => h.published_at !== '2016-02-29T00:00:00.000Z')).toBe(true);
  }
  expect(parseCmsEvents(await exportPublishedEvents(fixture.db), [])[0].publishedAt).toBe('2016-02-29T00:00:00.000Z');
  const scratch = await mkdtemp(join(tmpdir(), 'paf-imported-dates-'));
  try {
    const input = join(scratch, 'manifest.json');
    await writeFile(input, JSON.stringify(lastManifest!), { mode: 0o600 });
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, ['cms/scripts/prepare-staging-release.mjs', input], {
      cwd: root, env: { ...process.env, PUBLICATION_TARGET: 'migration' }, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
    });
    const { output } = JSON.parse(stdout.trim());
    const paths = [...lastManifest!.snapshot.events.map(e => `/events/${e.payload.slug}/`),
      ...lastManifest!.blogs.map(b => b.path), ...lastManifest!.articles.map(a => a.path.split('#')[0])];
    for (const path of paths) {
      const html = await readFile(join(output, path.slice(1), 'index.html'), 'utf8');
      expect(html).toContain('Changed');
      expect(html).toMatch(/2016[-/]02[-/]29/);
    }
  } finally { await rm(scratch, { recursive: true, force: true }); }
}, 180_000);

test('private, draft and unselected import dates do not cross the publication boundary', async () => {
  const hidden = await imported('news', 'publish', 'not-a-date');
  expect(await importedPublicationDates(fixture.db)).toEqual(new Map());
  await expect(importedPublicationDates(fixture.db, hidden.id)).rejects.toThrow('invalid_imported_publication_date');
  for (const status of ['draft', 'private']) {
    const item = await imported('news', status, '2010/01/01');
    await expect(publish(item.id)).rejects.toThrow('wordpress_source_not_public');
    expect((await importedPublicationDates(fixture.db, item.id)).has(item.id)).toBe(false);
  }
});

test('invalid calendar days fail instead of being normalized or replaced with today', async () => {
  for (const value of ['2025/02/29', '2024/04/31', '0000/01/01', '', null]) {
    const item = await imported('news', 'publish', value);
    await expect(importedPublicationDates(fixture.db, item.id)).rejects.toThrow('invalid_imported_publication_date');
  }
});

test('older news keeps its original-year archive in the manifest and CMS public URL', async () => {
  const old = await imported('news', 'publish', '2010/01/01');
  await publish(old.id);
  for (let i = 0; i < 10; i++) await publish((await imported('news', 'publish', '2020/01/01')).id);
  const drafts = new ContentDraftRepository(fixture.db);
  await drafts.save({ actor: 'test', type: 'news', operationId: crypto.randomUUID(), target: { id: old.id, expectedVersion: 1 }, payload: { ...old.payload, title: 'Changed old news' } });
  const manifest = await publish(old.id, 2, 1);
  expect(manifest.articles.find(a => a.content.title === 'Changed old news')!.path).toBe(`/news/archive/2010/#cms-${old.id}`);
  const response = await publication(new Request(`https://cms.example/api/contents/${old.id}/publication`), fixture.db,
    { id: 'test', email: 'test@example.com', name: 'Test' }, old.id,
    { supportsLocalBlog: true, localSiteOrigin: 'https://site.example', deploy: async () => ({ status: 'unknown' }), inspect: async () => ({ status: 'unknown' }) });
  expect(await response.json()).toMatchObject({ url: `https://site.example/news/archive/2010/#cms-${old.id}` });
});
