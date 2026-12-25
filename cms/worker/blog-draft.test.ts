import { readFile, readdir } from 'node:fs/promises';
import { unstable_splitSqlQuery } from 'wrangler';
import { beforeEach, afterEach, expect, test } from 'vitest';
import { createWorkerFixture } from '../src/testing/fixtures';
import { emptyBlogDraft } from '../src/features/blog/draft';
import { emptyDraft } from '../src/features/events/draft';
import { validateBlogDraft } from './blog-draft';
import { prepareBlogPublication } from './blog-publication';
let fixture: Awaited<ReturnType<typeof createWorkerFixture>>;
const request = (path: string, method = 'GET', body?: unknown) => fixture.runtime.dispatchFetch('http://localhost' + path, { method, headers: { Origin: 'http://127.0.0.1:5174', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
const create = (type = 'blog', payload: unknown = emptyBlogDraft(), operationId = crypto.randomUUID()) => request('/api/contents', 'POST', { type, payload, operationId });
beforeEach(async () => {
  fixture = await createWorkerFixture('local');
  for (const file of (await readdir(new URL('../migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort()) {
    await fixture.db.batch(unstable_splitSqlQuery(await readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8')).map(sql => fixture.db.prepare(sql)));
  }
});
afterEach(async () => { await fixture?.dispose(); });
test('blog saves empty/unclassified content, edits, replays and rejects stale updates', async () => {
  const operationId = crypto.randomUUID(); const payload = emptyBlogDraft();
  const response = await create('blog', payload, operationId); expect(response.status).toBe(201);
  const saved = await response.json() as any;
  expect(saved).toMatchObject({ type: 'blog', payloadSchemaVersion: 'blog-draft/v1', version: 1, payload });
  const next = { ...payload, title: '編集後', isRecommended: true };
  expect((await request(`/api/contents/${saved.id}`, 'PUT', { expectedVersion: 1, operationId: crypto.randomUUID(), payload: next })).status).toBe(200);
  expect(await (await create('blog', payload, operationId)).json()).toEqual(saved);
  expect((await create('event', emptyDraft(), operationId)).status).toBe(409);
  expect((await request(`/api/contents/${saved.id}`, 'PUT', { expectedVersion: 1, operationId: crypto.randomUUID(), payload: next })).status).toBe(409);
  expect((await request(`/api/contents/${saved.id}`, 'PUT', { expectedVersion: 2, operationId: crypto.randomUUID(), payload: emptyDraft() })).status).toBe(422);
  expect((await (await request(`/api/contents/${saved.id}`)).json() as any).payload).toEqual(next);
  for (const action of ['publication', 'check-publication', 'restore']) expect((await request(`/api/contents/${saved.id}/${action}`, 'POST', {})).status).toBe(422);
  expect(await (await request(`/api/contents/${saved.id}/publication`)).json()).toMatchObject({ enabled: false, published: false });
});
test('type isolates counts and readable text search, excluding link attributes', async () => {
  await create('event', { ...emptyDraft(), title: 'イベントだけ' });
  await create('blog', { ...emptyBlogDraft(), title: 'ブログだけ', body: { schemaVersion: 2, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '本文', marks: [{ type: 'link', attrs: { href: 'https://example.com/hidden-url' } }] }, { type: 'text', text: '検索語' }] }] } } });
  const list = async (type: string, q = '') => (await (await request(`/api/contents?type=${type}&q=${encodeURIComponent(q)}`)).json()) as any;
  expect(await list('blog')).toMatchObject({ count: 1, total: 1 });expect(await list('event')).toMatchObject({ count: 1, total: 1 });
  expect((await list('blog', '本文検索語')).count).toBe(1);expect((await list('event', '本文検索語')).count).toBe(0);expect((await list('blog', 'hidden-url')).count).toBe(0);
  const categories = await (await request('/api/categories')).json() as any;expect(categories.items).toHaveLength(5);
  expect((await create('blog', { ...emptyBlogDraft(), categoryId: categories.items[0].id })).status).toBe(201);
  expect((await create('blog', { ...emptyBlogDraft(), categoryId: 'unknown' })).status).toBe(422);
});
test('new text validator rejects unknown nodes, archive refs and dangerous links', () => {
  const withNode = (node: any) => ({ ...emptyBlogDraft(), body: { schemaVersion: 2, doc: { type: 'doc', content: [node] } } });
  expect(validateBlogDraft(emptyBlogDraft())).toBe(true);
  expect(validateBlogDraft(withNode({ type: 'image', attrs: { src: 'https://example.com/a.jpg' } }))).toBe(false);
  expect(validateBlogDraft(withNode({ type: 'paragraph', attrs: { sourceRef: 'legacy_' + 'a'.repeat(32) } }))).toBe(false);
  expect(validateBlogDraft(withNode({ type: 'paragraph', content: [{ type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }))).toBe(false);
  expect(validateBlogDraft(withNode({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '太字', marks: [{ type: 'bold' }] }] }))).toBe(true);
});
test('migration retains existing event operations, publication/history rows and foreign keys', async () => {
  const old = await createWorkerFixture('local');
  try {
    const apply = async (url: URL) => old.db.batch(unstable_splitSqlQuery(await readFile(url, 'utf8')).map(sql => old.db.prepare(sql)));
    for (const name of (await readdir(new URL('../migrations/', import.meta.url))).filter(n => n.endsWith('.sql') && n < '0008').sort()) await apply(new URL(`../migrations/${name}`, import.meta.url));
    await apply(new URL('../e2e/history-fixtures.sql', import.meta.url));
    const tables = ['content_drafts', 'draft_operations', 'publication_operations', 'publication_revisions', 'publication_state', 'protected_drafts', 'restore_operations'];
    const snapshot = async () => Promise.all(tables.map(async t => (await old.db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()).results));
    const body = JSON.stringify({ type: 'event', operationId: crypto.randomUUID(), payload: emptyDraft() });
    const post = () => old.runtime.dispatchFetch('http://localhost/api/contents', { method: 'POST', headers: { Origin: 'http://127.0.0.1:5174', 'Content-Type': 'application/json' }, body });
    const original = await (await post()).json();const before = await snapshot();
    await apply(new URL('../migrations/0008_blog_drafts.sql', import.meta.url));
    expect(await snapshot()).toEqual(before);
    expect((await old.db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    expect(await (await post()).json()).toEqual(original);
  } finally { await old.dispose(); }
});

test('blog duplication preserves body/settings, resets slug, isolates edits and replays one copy', async () => {
  const payload = { ...emptyBlogDraft(), title: 'ブログ原本', slug: 'original-blog', categoryId: '2879', isRecommended: true, isWorkshopReport: true,
    body: { schemaVersion: 2, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '太字本文', marks: [{ type: 'bold' }] }] }] } } };
  const source = await (await create('blog', payload)).json() as any;
  const body = { expectedVersion: source.version, operationId: crypto.randomUUID() };
  const path = `/api/contents/${source.id}/duplicate`;
  const responses = await Promise.all([request(path, 'POST', body), request(path, 'POST', body)]);
  expect(responses.map(r => r.status)).toEqual([201, 201]);
  const [copy, replay] = await Promise.all(responses.map(r => r.json())) as any[];
  expect(copy).toEqual(replay);expect(copy.id).not.toBe(source.id);
  expect(copy).toMatchObject({ type: 'blog', payloadSchemaVersion: 'blog-draft/v1', version: 1 });
  const { slug, ...copiedPayload } = payload;expect(copy.payload).toEqual(copiedPayload);
  expect(await fixture.db.prepare('SELECT copied_from_id FROM content_drafts WHERE id = ?').bind(copy.id).first('copied_from_id')).toBe(source.id);
  expect((await request(`/api/contents/${copy.id}`, 'PUT', { expectedVersion: 1, operationId: crypto.randomUUID(), payload: { ...copy.payload, title: '複製だけ変更' } })).status).toBe(200);
  expect(await (await request(`/api/contents/${source.id}`)).json()).toEqual(source);
  expect((await request(`/api/contents/${source.id}`, 'PUT', { expectedVersion: 1, operationId: crypto.randomUUID(), payload: { ...payload, title: '原本の新しい版' } })).status).toBe(200);
  expect(await (await request(path, 'POST', body)).json()).toEqual(copy);
  expect((await request(path, 'POST', { ...body, operationId: crypto.randomUUID() })).status).toBe(409);
  expect(await fixture.db.prepare("SELECT count(*) AS n FROM content_drafts WHERE type = 'blog'").first('n')).toBe(2);
  expect(await fixture.db.prepare('SELECT count(*) AS n FROM publication_state').first('n')).toBe(0);
});


test('blog publication requires a category and resolves only an untouched URL to the content ID', async () => {
  const payload = { ...emptyBlogDraft(), title: '分類必須の公開' };
  const saved = await (await create('blog', payload)).json() as any;
  await expect(prepareBlogPublication(fixture.db, payload, saved.id)).rejects.toThrow('invalid_blog_publication');
  const classified = { ...payload, categoryId: '2879' };
  const candidate = await prepareBlogPublication(fixture.db, classified, saved.id);
  expect(candidate.content.slug).toBe(saved.id);
  expect(candidate.content.categoryId).toBe('2879');
  await expect(prepareBlogPublication(fixture.db, { ...classified, slug: '' }, saved.id)).rejects.toThrow('invalid_blog_publication');
  const explicit = await prepareBlogPublication(fixture.db, { ...classified, slug: 'existing-name' }, saved.id);
  expect(explicit.content.slug).toBe('existing-name');
  expect((await (await request(`/api/contents/${saved.id}`)).json() as any).payload).toEqual(payload);
});

test('word breaks survive API storage, duplication and publication snapshots', async () => {
  const payload = { ...emptyBlogDraft(), title: '改行候補', slug: 'word-break', categoryId: '2879' };
  payload.body.doc.content = [{ type: 'paragraph', content: [{ type: 'text', text: 'before' }, { type: 'wordBreak' }, { type: 'text', text: 'after' }] }];
  const response = await create('blog', payload); expect(response.status).toBe(201);
  const saved = await response.json() as any;
  expect((await (await request(`/api/contents/${saved.id}`)).json() as any).payload.body).toEqual(payload.body);
  const copy = await (await request(`/api/contents/${saved.id}/duplicate`, 'POST', { expectedVersion: saved.version, operationId: crypto.randomUUID() })).json() as any;
  expect(copy.payload.body).toEqual(payload.body);
  const publication = await prepareBlogPublication(fixture.db, payload);
  expect(publication.content.body).toEqual(payload.body);
  for (const bad of [{ type: 'wordBreak', attrs: { onclick: 'alert(1)' } }, { type: 'wordBreak', content: [{ type: 'text', text: 'hidden' }] }, { type: 'wordBreak', text: 'hidden' }]) {
    const invalid = structuredClone(payload);
    invalid.body.doc.content![0].content![1] = bad;
    expect((await create('blog', invalid)).status).toBe(422);
  }
});

test('embedded videos survive API storage, duplication and the publication/restore format', async () => {
  const payload = { ...emptyBlogDraft(), title: '動画の保持', slug: 'retained-video', categoryId: '2879' };
  payload.body.doc.content = [{ type: 'externalVideo', attrs: { provider: 'vimeo', videoId: '50026595', sourceUrl: 'https://player.vimeo.com/video/50026595?h=abcdef1234', width: 640, height: 512 } }];
  const response = await create('blog', payload); expect(response.status).toBe(201);
  const saved = await response.json() as any;
  expect((await (await request(`/api/contents/${saved.id}`)).json() as any).payload.body).toEqual(payload.body);
  const copy = await (await request(`/api/contents/${saved.id}/duplicate`, 'POST', { expectedVersion: saved.version, operationId: crypto.randomUUID() })).json() as any;
  expect(copy.payload.body).toEqual(payload.body);
  const publication = await prepareBlogPublication(fixture.db, payload);
  const { blogDraftFromPublication } = await import('./blog-publication');
  expect(blogDraftFromPublication(publication)?.body).toEqual(payload.body);
  const invalid = structuredClone(payload); invalid.body.doc.content![0].attrs!.videoId = 'other';
  expect((await create('blog', invalid)).status).toBe(422);
});
test('legacy text styles allow only observed structured values', () => {
  for (const attrs of [{ color: '#0000ff' }, { fontFamily: 'Times New Roman,serif', fontSize: 'medium' }, { color: 'red' }, { style: 'position:fixed' }, {}]) {
    const payload = { ...emptyBlogDraft(), body: { schemaVersion: 2, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧書式', marks: [{ type: 'legacyTextStyle', attrs }] }] }] } } };
    expect(validateBlogDraft(payload)).toBe('color' in attrs ? attrs.color === '#0000ff' : 'fontFamily' in attrs);
  }
});

test('English drafts keep Japanese data intact and restore by appending a revision', async () => {
  const jp = (await (await create('blog', { ...emptyBlogDraft(), title: '原文' })).json()) as any;
  const path = '/api/contents/' + jp.id + '/english';
  const read = async () => (await (await request(path)).json()) as any;
  const send = (expectedVersion: number, fields: object) =>
    request(path, 'POST', { operationId: crypto.randomUUID(), expectedVersion, ...fields });
  const save = {
    action: 'save',
    payload: { title: 'Original', body: emptyBlogDraft().body },
    sourceRevision: null,
  };
  expect(await read()).toMatchObject({ enabled: false, version: 0, draft: null, history: [] });
  expect((await send(0, save)).status).toBe(409);
  expect((await send(0, { action: 'configure', enabled: true })).status).toBe(200);
  const first = { ...save, expectedVersion: 1, operationId: crypto.randomUUID() };
  for (const result of await Promise.all([
    request(path, 'POST', first),
    request(path, 'POST', first),
  ]))
    expect(await result.json()).toEqual({ version: 2 });
  expect((await request(path, 'POST', { ...first, expectedVersion: 2 })).status).toBe(409);
  expect((await send(1, save)).status).toBe(409);
  expect(
    (await send(2, { ...save, payload: { ...save.payload, title: 'Correction' } })).status,
  ).toBe(200);
  expect((await send(3, { action: 'configure', enabled: false })).status).toBe(200);
  expect(await read()).toMatchObject({ enabled: false, draft: { title: 'Correction' } });
  expect((await send(4, { action: 'restore', from: 2 })).status).toBe(409);
  expect((await send(4, { action: 'configure', enabled: true })).status).toBe(200);
  expect((await send(5, { action: 'restore', from: 2 })).status).toBe(200);
  expect(await read()).toMatchObject({
    version: 6,
    draft: save.payload,
    history: [{ version: 6, restoredFrom: 2 }, { version: 3 }, { version: 2 }],
  });
  expect(await (await request(path + '?version=3')).json()).toMatchObject({ title: 'Correction' });
  expect(await (await request('/api/contents/' + jp.id)).json()).toMatchObject({
    version: jp.version,
    payload: jp.payload,
  });
  expect((await request(path + '?version=1')).status).toBe(404);
});
test('English editing rejects unrelated articles, malformed bodies and stale sources', async () => {
  const id = async (type: string, payload: unknown) =>
    ((await (await create(type, payload)).json()) as any).id;
  const path = '/api/contents/' + (await id('blog', emptyBlogDraft())) + '/english';
  expect(
    (await request('/api/contents/' + (await id('event', emptyDraft())) + '/english')).status,
  ).toBe(404);
  const post = (fields: object) =>
    request(path, 'POST', { operationId: crypto.randomUUID(), expectedVersion: 0, ...fields });
  expect((await post({ action: 'configure', enabled: 'true' })).status).toBe(422);
  expect(
    (await post({ action: 'save', payload: { title: 'Test', body: {} }, sourceRevision: null }))
      .status,
  ).toBe(422);
  expect(
    (await post({ action: 'save', payload: emptyBlogDraft(), sourceRevision: null })).status,
  ).toBe(422);
  expect((await post({ action: 'restore', from: 1 })).status).toBe(404);
  expect((await post({ action: 'configure', enabled: true })).status).toBe(200);
  expect(
    (
      await post({
        expectedVersion: 1,
        action: 'save',
        payload: { title: 'Test', body: emptyBlogDraft().body },
        sourceRevision: 'obsolete',
      })
    ).status,
  ).toBe(409);
});
test('English saves pin the confirmed original even after Japanese history rotates', async () => {
  const { id } = (await (
    await create('blog', { ...emptyBlogDraft(), title: '未公開の修正' })
  ).json()) as { id: string };
  const path = '/api/contents/' + id + '/english';
  const db = fixture.db;
  const publish = async (version: number, title: string) => {
    const data = JSON.stringify({
      type: 'blog',
      payloadSchemaVersion: 'blog-publication/v1',
      content: { ...emptyBlogDraft(), title },
    });
    await db
      .prepare(
        'INSERT INTO publication_revisions (id,content_id,version,payload,content_hash,published_at,published_by) VALUES (?,?,?,?,?,?,?)',
      )
      .bind('rev' + version, id, version, data, 'hash', new Date().toISOString(), 'editor')
      .run();
    await db
      .prepare(
        'INSERT OR REPLACE INTO publication_state (content_id,version,revision_id,content_hash) VALUES (?,?,?,?)',
      )
      .bind(id, version, 'rev' + version, 'hash')
      .run();
  };
  await publish(1, '公開中の原文');
  const send = (expectedVersion: number, fields: object) =>
    request(path, 'POST', { operationId: crypto.randomUUID(), expectedVersion, ...fields });
  await send(0, { action: 'configure', enabled: true });
  const save = {
    action: 'save',
    sourceRevision: 'rev1',
    payload: { title: 'First', body: emptyBlogDraft().body },
  };
  expect((await send(1, save)).status).toBe(200);
  await publish(2, '改訂後');
  await db.prepare("DELETE FROM publication_revisions WHERE id='rev1'").run();
  expect((await send(2, save)).status).toBe(409);
  expect(await (await request(path)).json()).toMatchObject({
    version: 2,
    source: { title: '公開中の原文' },
    publishedSource: { title: '改訂後' },
    sourceRevision: 'rev1',
    publishedRevision: 'rev2',
  });
});
