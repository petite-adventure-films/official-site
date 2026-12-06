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
import { linkImportedRoute, publishedImportedRoutes, registerImportedRoutes } from './imported-routes';
import snapshot from '../../../astro/data/wordpress-export.json';
import { exportPublishedEvents } from './publication-export';
import { parseCmsEvents } from '../../../astro/src/lib/cms-events';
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
async function imported(type: ContentType, status = 'publish', published: unknown = '2016/02/29', originalSlug?: string) {
  const id = crypto.randomUUID(); const sourceId = ++sequence;
  const category = await fixture.db.prepare('SELECT id FROM blog_categories LIMIT 1').first<{ id: string }>();
  const base = type === 'event' ? { ...emptyDraft(), startDate: '2026/12/30', venue: '会場' }
    : type === 'blog' ? { ...emptyBlogDraft(), categoryId: category!.id }
    : { ...emptyArticleDraft(type), ...(type === 'video' ? { youtubeId: 'abcdefghijk' } : {}) };
  const payload = { ...base, title: `Synthetic ${type}`, slug: originalSlug ?? `imported-${sourceId}` };
  const row = { legacyId: sourceId, type, publish: false, candidate: payload, source: { status, published, path: type === 'news' ? null : type === 'blog' ? `/${originalSlug ?? `imported-${sourceId}`}/` : `/${({ event: 'events', pressCoverage: 'media', video: 'channel' } as const)[type]}/${sourceId}/`, ...(type === 'news' ? { anchor: `news-${sourceId}` } : {}) } };
  await fixture.db.prepare('INSERT INTO wordpress_article_imports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(sourceId, 'b'.repeat(64), 'c'.repeat(64), 'a'.repeat(64), id, status, type, JSON.stringify(row), '2026-12-01T00:00:00.000Z').run();
  return { id, payload, sourceId };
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


test('explicit links preserve old paths, exclude unpublished records, and survive replay and rename', async () => {
  const items = [];
  for (const type of ['event', 'blog', 'news', 'pressCoverage', 'video'] as const) {
    const item = await imported(type); items.push(item);
    expect((await linkImportedRoute(fixture.db, item.sourceId, 'c'.repeat(64))).existing).toBe(false);
    expect((await publishedImportedRoutes(fixture.db, item.id)).some(r => r.contentId === item.id)).toBe(false);
    await linkImportedRoute(fixture.db, item.sourceId, 'c'.repeat(64), true);
    expect((await linkImportedRoute(fixture.db, item.sourceId, 'c'.repeat(64), true)).existing).toBe(true);
    expect(await publishedImportedRoutes(fixture.db)).toHaveLength(items.length - 1);
    const manifest = await publish(item.id);
    expect([...manifest.snapshot.events, ...manifest.blogs, ...manifest.articles].filter(e => e.imported)).toHaveLength(items.length);
    if (type !== 'blog' && type !== 'news') expect(manifest.redirects).toContainEqual({ from: `/${({ event: 'events', pressCoverage: 'media', video: 'channel' } as const)[type]}/${item.sourceId}/`, to: `/${({ event: 'events', pressCoverage: 'media', video: 'channel' } as const)[type]}/imported-${item.sourceId}/` });
  }
  const blog = items[1];
  await new ContentDraftRepository(fixture.db).save({ actor: 'test', type: 'blog', operationId: crypto.randomUUID(), target: { id: blog.id, expectedVersion: 1 }, payload: { ...blog.payload, slug: 'renamed-blog' } });
  const manifest = await publish(blog.id, 2, 1);
  expect(manifest.redirects).toContainEqual({ from: `/imported-${blog.sourceId}/`, to: '/renamed-blog/' });
  expect(manifest.blogs[0].imported?.sourceId).toBe(blog.sourceId);
});

test('private/draft, wrong hashes, owned URLs and unresolved publication reject registration atomically', async () => {
  for (const status of ['private', 'draft']) {
    const item = await imported('blog', status);
    await expect(linkImportedRoute(fixture.db, item.sourceId, 'c'.repeat(64), true)).rejects.toThrow('invalid_imported_route_source');
  }
  const item = await imported('event');
  await expect(linkImportedRoute(fixture.db, item.sourceId, 'd'.repeat(64), true)).rejects.toThrow('invalid_imported_route_source');
  await fixture.db.prepare("INSERT INTO event_url_owners VALUES (?, 'someone-else', 'cms')").bind(String(item.sourceId)).run();
  await expect(linkImportedRoute(fixture.db, item.sourceId, 'c'.repeat(64), true)).rejects.toThrow();
  expect(await fixture.db.prepare('SELECT * FROM wordpress_route_links').all()).toMatchObject({ results: [] });
  const next = await imported('news');
  await new PublicationService(fixture.db).prepare({ actor: 'test', contentId: next.id, operationId: crypto.randomUUID(), expectedVersion: 1, expectedPublicationVersion: 0 }, true);
  await expect(linkImportedRoute(fixture.db, next.sourceId, 'c'.repeat(64), true)).rejects.toThrow();
  await fixture.db.prepare("UPDATE publication_operations SET state='failed' WHERE content_id=?").bind(next.id).run();
  await expect(linkImportedRoute(fixture.db, next.sourceId, 'c'.repeat(64), true)).rejects.toThrow();
});

test('a five-type release replaces legacy copies, preserves news anchors and emits old-path redirects', async () => {
  const categories = { blog: snapshot.content.blogs, event: snapshot.content.events, news: snapshot.content.news, pressCoverage: snapshot.content.media, video: snapshot.content.channels };
  let manifest: Awaited<ReturnType<typeof buildPublicationManifest>>;
  for (const type of ['event', 'blog', 'news', 'pressCoverage', 'video'] as const) {
    const source = categories[type][0]; sequence = source.id - 1;
    const item = await imported(type, 'publish', '2016/02/29', type === 'blog' ? decodeURIComponent(snapshot.content.blogs[0].name) : undefined);
    await linkImportedRoute(fixture.db, item.sourceId, 'c'.repeat(64), true);
    manifest = await publish(item.id);
  }
  const scratch = await mkdtemp(join(tmpdir(), 'paf-imported-routes-'));
  try {
    const input = join(scratch, 'manifest.json');
    await writeFile(input, JSON.stringify(manifest!), { mode: 0o600 });
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, ['cms/scripts/prepare-staging-release.mjs', input], {
      cwd: root, env: { ...process.env, PUBLICATION_TARGET: 'migration' }, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
    });
    const { output } = JSON.parse(stdout.trim());
    const news = await readFile(join(output, 'news/archive/2016/index.html'), 'utf8');
    expect(news.match(new RegExp(`id="news-${categories.news[0].id}"`, 'g'))).toHaveLength(1);
    expect(news).toContain('Synthetic news');
    const redirects = await readFile(join(output, '_redirects'), 'utf8');
    for (const [type, section] of [['event','events'], ['pressCoverage','media'], ['video','channel']] as const) {
      const id = categories[type][0].id;
      expect(redirects).toContain(`/${section}/${id}/ /${section}/imported-${id}/ 301`);
      await expect(readFile(join(output, section, String(id), 'index.html'))).rejects.toThrow();
      expect(await readFile(join(output, section, `imported-${id}`, 'index.html'), 'utf8')).toContain(`Synthetic ${type}`);
    }
    expect(await readFile(join(output, decodeURIComponent(categories.blog[0].name), 'index.html'), 'utf8')).toContain('Synthetic blog');
  } finally { await rm(scratch, { recursive: true, force: true }); }
}, 180_000);

test('batch preflight validates all requests before writes and replay preserves ledger and draft data', async () => {
  const first = await imported('event'); const hidden = await imported('news', 'private');
  const request = (sourceId: number) => ({ sourceId, rowHash: 'c'.repeat(64) });
  const before = await fixture.db.prepare('SELECT * FROM content_drafts ORDER BY id').all();
  await expect(registerImportedRoutes({ db: fixture.db, bytes: JSON.stringify([request(first.sourceId), request(hidden.sourceId)]), apply: true, limit: 1 })).rejects.toThrow();
  expect((await fixture.db.prepare('SELECT * FROM wordpress_route_links').all()).results).toHaveLength(0);
  const args = { db: fixture.db, bytes: JSON.stringify([request(first.sourceId)]), apply: true, limit: 1 };
  expect(await registerImportedRoutes(args)).toMatchObject({ registered: 1, existing: 0 });
  expect(await registerImportedRoutes(args)).toMatchObject({ registered: 0, existing: 1 });
  expect((await fixture.db.prepare('SELECT * FROM content_drafts ORDER BY id').all()).results).toEqual(before.results);
  await expect(fixture.db.prepare('UPDATE wordpress_route_links SET old_slug = ?').bind('other').run()).rejects.toThrow();
  await expect(fixture.db.prepare('DELETE FROM wordpress_route_links').run()).rejects.toThrow();
  const other = await imported('event');
  await expect(fixture.db.prepare('INSERT INTO wordpress_route_links VALUES (?, ?, ?, NULL)').bind(other.sourceId, other.id, 'unrelated').run()).rejects.toThrow();
});

test('resumes an indeterminate committed write without duplicating links', async () => {
  const item = await imported('event');
  let lost = false;
  const db = { prepare(sql: string) {
    const wrap = (statement: ReturnType<typeof fixture.db.prepare>): ReturnType<typeof fixture.db.prepare> => ({
      bind: (...args: unknown[]) => wrap(statement.bind(...args)),
      first: () => statement.first(), all: () => statement.all(),
      run: async () => {
        const result = await statement.run();
        if (sql.startsWith('INSERT INTO wordpress_route_links') && !lost) { lost = true; throw Error('Network connection lost'); }
        return result;
      },
    });
    return wrap(fixture.db.prepare(sql));
  } };
  const args = { db, bytes: JSON.stringify([{sourceId:item.sourceId,rowHash:'c'.repeat(64)}]), apply:true, limit:1 };
  await expect(registerImportedRoutes(args)).rejects.toThrow('Network connection lost');
  expect(await registerImportedRoutes(args)).toMatchObject({registered:0,existing:1});
  expect((await fixture.db.prepare('SELECT * FROM wordpress_route_links').all()).results).toHaveLength(1);
});

test('rejects ownership acquired after preflight at the atomic insert', async () => {
  const item = await imported('event');
  const db = { prepare(sql: string) {
    const wrap = (statement: ReturnType<typeof fixture.db.prepare>): ReturnType<typeof fixture.db.prepare> => ({
      bind: (...args: unknown[]) => wrap(statement.bind(...args)),
      first: () => statement.first(), all: () => statement.all(),
      run: async () => {
        if (sql.startsWith('INSERT INTO wordpress_route_links')) {
          await fixture.db.prepare("INSERT INTO event_url_owners VALUES (?, NULL, 'system')").bind(String(item.sourceId)).run();
        }
        return statement.run();
      },
    });
    return wrap(fixture.db.prepare(sql));
  } };
  await expect(registerImportedRoutes({ db, bytes: JSON.stringify([{ sourceId: item.sourceId, rowHash: 'c'.repeat(64) }]), apply: true, limit: 1 })).rejects.toThrow('wordpress_route_conflict');
  expect((await fixture.db.prepare('SELECT * FROM wordpress_route_links').all()).results).toHaveLength(0);
  expect(await fixture.db.prepare('SELECT origin FROM event_url_owners WHERE slug = ?').bind(String(item.sourceId)).first()).toEqual({ origin: 'system' });
});
