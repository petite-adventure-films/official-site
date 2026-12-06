import { readFile, readdir } from 'node:fs/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { unstable_splitSqlQuery } from 'wrangler';
import { createWorkerFixture } from '../../src/testing/fixtures';
import worker from '../index';
import { wordpressLinkPath, cmsWordpressLink } from '../../../packages/content-schema/wordpress-link';

let fixture: Awaited<ReturnType<typeof createWorkerFixture>>;
let sequence = 910000;
async function imported(path: string, status = 'private') {
  const sourceId = ++sequence, id = crypto.randomUUID();
  const row = { legacyId: sourceId, type: 'blog', publish: false,
    source: { path, originalUrl: 'https://www.petiteadventurefilms.com' + path, status },
    candidate: { type: 'blog', title: 'Synthetic private link target', slug: `test-${sourceId}` } };
  await fixture.db.prepare('INSERT INTO wordpress_article_imports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(sourceId, 'b'.repeat(64), 'c'.repeat(64), 'a'.repeat(64), id, status, 'blog', JSON.stringify(row), '2026-12-06T00:00:00.000Z').run();
  return id;
}
const open = (url: string) => fixture.runtime.dispatchFetch('http://localhost/api/wordpress-links/open?url=' + encodeURIComponent(url), { redirect: 'manual' });
beforeAll(async () => {
  fixture = await createWorkerFixture('local');
  for (const name of (await readdir(new URL('../../migrations/', import.meta.url))).filter(n => n.endsWith('.sql')).sort()) {
    await fixture.db.batch(unstable_splitSqlQuery(await readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8')).map(s => fixture.db.prepare(s)));
  }
  await fixture.db.prepare('INSERT INTO wordpress_import_reports VALUES (?, ?, ?)').bind('a'.repeat(64), '{}', '2026-12-06').run();
});
afterAll(async () => { await fixture?.dispose(); });

test('only main-site permalinks are eligible; encoding and www retain identity', () => {
  expect(wordpressLinkPath('http://www.petiteadventurefilms.com/%E6%97%A5%E6%9C%AC/')).toBe('/日本/');
  for (const url of ['https://en.petiteadventurefilms.com/post/', 'https://other.example/post/',
    'https://petiteadventurefilms.com:8443/post/', 'https://user@petiteadventurefilms.com/post/',
    'https://petiteadventurefilms.com/post/?p=1', 'https://petiteadventurefilms.com/post/#part', 'javascript:alert(1)']) {
    expect(wordpressLinkPath(url)).toBeNull(); expect(cmsWordpressLink(url)).toBeNull();
  }
});

test('private and draft targets open the existing CMS article without mutating original or saved content', async () => {
  for (const status of ['private', 'draft']) {
    const id = await imported(`/${status}-target/`, status);
    const before = await fixture.db.prepare('SELECT * FROM wordpress_article_imports WHERE content_id = ?').bind(id).first();
    const saved = await fixture.db.prepare('SELECT * FROM content_drafts WHERE id = ?').bind(id).first();
    const response = await open(`http://petiteadventurefilms.com/${status}-target/`);
    expect(response.status).toBe(302); expect(response.headers.get('Location')).toBe(`/cms/blog/${id}/edit`);
    expect(response.headers.get('Cache-Control')).toBe('no-store'); expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(await response.text()).toBe('');
    expect(await fixture.db.prepare('SELECT * FROM wordpress_article_imports WHERE content_id = ?').bind(id).first()).toEqual(before);
    expect(await fixture.db.prepare('SELECT * FROM content_drafts WHERE id = ?').bind(id).first()).toEqual(saved);
  }
});

test('public, unknown and missing targets keep the original link, while ambiguous targets stop', async () => {
  await imported('/public-target/', 'publish');
  const removed = await imported('/removed-target/');
  await fixture.db.prepare('DELETE FROM content_drafts WHERE id = ?').bind(removed).run();
  for (const path of ['/public-target/', '/unknown-target/', '/removed-target/']) {
    const url = 'https://petiteadventurefilms.com' + path;
    expect((await open(url)).headers.get('Location')).toBe(url);
  }
  await imported('/ambiguous/'); await imported('/ambiguous/');
  const response = await open('https://petiteadventurefilms.com/ambiguous/');
  expect(response.status).toBe(409); expect(response.headers.get('Location')).toBeNull();
});

test('rejects external redirect requests and authentication fails before reading private provenance', async () => {
  expect((await open('https://other.example/')).status).toBe(400);
  const response = await worker.fetch(new Request('https://cms.example.test/api/wordpress-links/open?url=secret'));
  expect(response.status).toBe(401); expect(response.headers.get('Location')).toBeNull();
  expect(await response.json()).toEqual({ error: 'unauthorized' });
});
