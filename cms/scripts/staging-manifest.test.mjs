import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { manifestReleaseHash, validateStagingManifest } from './staging-manifest.mjs';
function eventManifest() {
  const payload = { type: 'event', payloadSchemaVersion: 'event-publication/v1', slug: 'review-event', title: 'Fixed candidate' };
  return { delivery: { operationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', contentId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', attempt: 1, payload,
    hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex'), routes: { canonicalPath: '/events/review-event/' } },
    snapshot: { schemaVersion: 'cms-events/v1', events: [{ id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', payload: structuredClone(payload) }] }, blogs: [], articles: [], assets: [], redirects: [] };
}
test('accepts the event candidate only when its content, identity and canonical path match', () => {
  assert.doesNotThrow(() => validateStagingManifest(eventManifest()));
  for (const mutate of [m => m.snapshot.events.splice(0), m => m.snapshot.events[0].payload.title = 'Other', m => m.snapshot.events[0].id = 'other', m => m.delivery.routes.canonicalPath = '/events/other/', m => m.delivery.hash = '0'.repeat(64)]) {
    const manifest = eventManifest(); mutate(manifest); assert.throws(() => validateStagingManifest(manifest));
  }
});
test('rejects unsafe redirects', () => {
  const manifest = eventManifest(); manifest.redirects.push({ from: '//other.example/', to: '/events/review-event/' });
  assert.throws(() => validateStagingManifest(manifest));
});
test('CMS release taxonomy is restricted to migration and participates in the release hash', () => {
  const manifest = eventManifest();
  manifest.blogs.push({ content: { categoryId: 'c1', filmTagIds: ['f1'] } });
  const legacyHash = manifestReleaseHash(manifest);
  manifest.taxonomy = {
    blogCategories: [{ id: 'c1', name: '分類' }],
    filmTags: [{ id: 'f1', name: '作品' }],
  };
  assert.doesNotThrow(() => validateStagingManifest(manifest, 'migration'));
  assert.throws(() => validateStagingManifest(manifest, 'staging'), /Invalid CMS release taxonomy/);
  assert.notEqual(manifestReleaseHash(manifest), legacyHash);
  const hash = manifestReleaseHash(manifest);
  manifest.taxonomy.filmTags[0].name = '変更後';
  assert.notEqual(manifestReleaseHash(manifest), hash);
  manifest.taxonomy.filmTags.push({ id: 'f1', name: '重複' });
  assert.throws(() => validateStagingManifest(manifest, 'migration'), /Invalid CMS release taxonomy/);
  manifest.taxonomy.filmTags = [];
  assert.throws(() => validateStagingManifest(manifest, 'migration'), /Unknown CMS release taxonomy reference/);
});

test('reused migration assets require the migration target and an unambiguous immutable identity', () => {
  const manifest = eventManifest();
  const asset = { id: `asset_${'a'.repeat(32)}`, extension: 'pdf', sha256: 'b'.repeat(64), sizeBytes: 20 };
  manifest.reusedAssets = [asset];
  assert.doesNotThrow(() => validateStagingManifest(manifest, 'migration'));
  assert.throws(() => validateStagingManifest(manifest, 'staging'), /Invalid reused migration media/);
  for (const change of [
    m => { m.reusedAssets.push(asset); },
    m => { m.assets.push({ ...asset, bytes: 'dGVzdA==' }); },
    m => { m.reusedAssets[0].sha256 = 'invalid'; },
    m => { m.reusedAssets[0].bytes = 'dGVzdA=='; },
    m => { m.reusedAssets[0].sizeBytes = 21 * 1024 * 1024; },
  ]) {
    const invalid = structuredClone(manifest);
    change(invalid);
    assert.throws(() => validateStagingManifest(invalid, 'migration'), /Invalid reused migration media/);
  }
});

test('accepts slashless old URLs only as local redirect sources', () => {
  const manifest = eventManifest();
  manifest.redirects = [{ from: '/events/123', to: '/events/review-event/' }];
  assert.doesNotThrow(() => validateStagingManifest(manifest));
  for (const from of ['//other.example', '/events/123?x=1', '/events/*', '/events/123#fragment', '/events/a b']) {
    const copy = structuredClone(manifest); copy.redirects[0].from = from;
    assert.throws(() => validateStagingManifest(copy));
  }
  manifest.redirects[0].to = '/events/review-event';
  assert.throws(() => validateStagingManifest(manifest));
});

test('continues to accept blog and news candidates and rejects missing routes', () => {
  for (const [type, path] of [['blog', '/blog-review/'], ['news', '/news/#cms-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb']]) {
    const m = eventManifest(); m.delivery.payload = { type, content: { title: 'Article' } };
    m.delivery.hash = createHash('sha256').update(JSON.stringify(m.delivery.payload)).digest('hex');
    m.delivery.routes.canonicalPath = path;
    const entries = type === 'blog' ? m.blogs : m.articles; entries.push({ path, type, content: m.delivery.payload.content });
    assert.doesNotThrow(() => validateStagingManifest(m));
    entries.pop(); assert.throws(() => validateStagingManifest(m));
  }
});

test('news candidates retain their identity and content after moving to a later page', () => {
  const m = eventManifest();
  m.delivery.payload = { type: 'news', content: { title: 'Old news' } };
  m.delivery.hash = createHash('sha256').update(JSON.stringify(m.delivery.payload)).digest('hex');
  m.delivery.routes.canonicalPath = `/news/#cms-${m.delivery.contentId}`;
  m.articles = [{ type: 'news', path: `/news/page/2/#cms-${m.delivery.contentId}`, content: { title: 'Old news' } }];
  assert.doesNotThrow(() => validateStagingManifest(m));
  for (const path of ['/news/page/1/', '/other/', '//other.example/news/']) {
    const copy = structuredClone(m); copy.articles[0].path = `${path}#cms-${m.delivery.contentId}`;
    assert.throws(() => validateStagingManifest(copy));
  }
  const altered = structuredClone(m); altered.articles[0].content.title = 'Changed';
  assert.throws(() => validateStagingManifest(altered));
  const wrongIdentity = structuredClone(m); wrongIdentity.delivery.contentId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  assert.throws(() => validateStagingManifest(wrongIdentity));
  const other = structuredClone(m); other.articles[0].path = '/news/page/2/#cms-cccccccc-cccc-cccc-cccc-cccccccccccc';
  assert.throws(() => validateStagingManifest(other));
});

test('generated news requires exactly one retained legacy anchor', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { checkArticlePaths } = await import('./publication-runner.mjs');
  const root = await mkdtemp(join(tmpdir(), 'paf-news-anchor-'));
  try {
    await mkdir(join(root, 'news'));
    const path = '/news/#cms-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const entry = { type: 'news', path, imported: { anchor: 'news-123' } };
    const marker = `<article data-cms-article="${Buffer.from(path).toString('hex')}">`;
    for (const count of [0, 1, 2]) {
      await writeFile(join(root, 'news/index.html'), marker + '<span id="news-123"></span>'.repeat(count));
      if (count === 1) await assert.doesNotReject(checkArticlePaths(root, [entry]));
      else await assert.rejects(checkArticlePaths(root, [entry]), /imported_anchor_missing_or_duplicate/);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('only candidate CMS images can have immutable WebP addresses', () => {
  const manifest = eventManifest();
  const id = 'asset_' + 'a'.repeat(32);
  manifest.display = { [id]: 'b'.repeat(64) };
  assert.throws(() => validateStagingManifest(manifest, 'migration'), /invalid_display_manifest/);
  manifest.publicationMedia = [{ id, extension: 'jpg', sizeBytes: 1000, sha256: 'c'.repeat(64) }];
  assert.doesNotThrow(() => validateStagingManifest(manifest, 'migration'));
  manifest.display[id] = '../invalid';
  assert.throws(() => validateStagingManifest(manifest, 'migration'), /invalid_display_manifest/);
});
