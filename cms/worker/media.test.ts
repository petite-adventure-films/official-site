import { readFile, readdir } from 'node:fs/promises';
import { unstable_splitSqlQuery } from 'wrangler';
import { beforeEach, afterEach, expect, test } from 'vitest';
import { createWorkerFixture } from '../src/testing/fixtures';
import { emptyBlogDraft } from '../src/features/blog/draft';
import { inspectMedia } from './services/media-files';
import { media } from './routes/media';
let f: Awaited<ReturnType<typeof createWorkerFixture>>;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8WQAAAAASUVORK5CYII=', 'base64');
const pdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const req = (path: string, method = 'GET', body?: unknown) => f.runtime.dispatchFetch('http://localhost' + path, { method, headers: { Origin: 'http://127.0.0.1:5174', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
const input = async (bytes = png, mimeType = 'image/png') => ({ operationId: crypto.randomUUID(), filename: mimeType === 'image/png' ? '画像.png' : '資料.pdf', mimeType, sizeBytes: bytes.length, sha256: Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex') });
const send = (id: string, bytes = png, mime = 'image/png') => f.runtime.dispatchFetch('http://localhost/api/local/media/' + id, { method: 'PUT', headers: { Origin: 'http://127.0.0.1:5174', 'Content-Type': mime }, body: bytes });
beforeEach(async () => {
  f = await createWorkerFixture('local');
  for (const name of (await readdir(new URL('../migrations/', import.meta.url))).filter(n => n.endsWith('.sql')).sort()) await f.db.batch(unstable_splitSqlQuery(await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8')).map(sql => f.db.prepare(sql)));
});
afterEach(async () => { await f?.dispose(); });
test('upload confirms one immutable asset, authenticates downloads and preserves references in drafts/copies', async () => {
  const body = await input();
  const start = await req('/api/media/uploads', 'POST', body);expect(start.status).toBe(201);const registration = await start.json() as any;
  expect((await (await req('/api/media/uploads', 'POST', body)).json() as any).id).toBe(registration.id);
  expect((await req('/api/media/uploads', 'POST', { ...body, filename: 'different.png' })).status).toBe(409);
  expect((await req(`/api/media/${registration.id}/complete`, 'POST', {})).status).toBe(409);
  const payload = { ...emptyBlogDraft(), body: { schemaVersion: 2, doc: { type: 'doc', content: [{ type: 'assetImage', attrs: { assetId: registration.id, alt: '写真' } }] } } };
  const save = () => req('/api/contents', 'POST', { operationId: crypto.randomUUID(), type: 'blog', payload });
  expect((await save()).status).toBe(422);
  expect((await send(registration.id)).status).toBe(204);
  const result = await req(`/api/media/${registration.id}/complete`, 'POST', {});expect(result.status).toBe(200);const asset = await result.json() as any;
  expect(asset).toMatchObject({ id: registration.id, kind: 'image', original: { width: 1, height: 1, sizeBytes: png.length, sha256: body.sha256 } });
  expect(await (await req(`/api/media/${registration.id}/complete`, 'POST', {})).json()).toEqual(asset);
  expect((await (await req('/api/media/uploads', 'POST', body)).json() as any).asset).toEqual(asset);
  expect((await send(registration.id)).status).toBe(410);
  const file = await req(`/api/media/${registration.id}/file`);expect(file.headers.get('X-Content-Type-Options')).toBe('nosniff');expect(Buffer.from(await file.arrayBuffer())).toEqual(png);
  expect((await (await req('/api/media?kind=image&q=' + encodeURIComponent('画像'))).json() as any).count).toBe(1);
  expect((await (await req('/api/media?kind=document')).json() as any).count).toBe(0);
  const saved = await (await save()).json() as any;expect(saved.payload).toEqual(payload);
  for (const path of [`/api/media/${asset.id}/file`, `/api/media/${asset.id}/complete`, `/api/local/media/${asset.id}`, `/api/media/${asset.id}`]) {
    expect([404, 405], path).toContain((await req(path, 'DELETE')).status);
  }
  expect(Buffer.from(await (await req(`/api/media/${asset.id}/file`)).arrayBuffer())).toEqual(png);
  const copy = await (await req(`/api/contents/${saved.id}/duplicate`, 'POST', { operationId: crypto.randomUUID(), expectedVersion: saved.version })).json() as any;expect(copy.payload.body).toEqual(payload.body);
});
test('PDF is a downloadable document and image references cannot use it', async () => {
  const registration = await (await req('/api/media/uploads', 'POST', await input(pdf, 'application/pdf'))).json() as any;
  await send(registration.id, pdf, 'application/pdf');
  expect((await req(`/api/media/${registration.id}/complete`, 'POST', {})).status).toBe(200);
  expect((await req(`/api/media/${registration.id}/file`)).headers.get('Content-Disposition')).toMatch(/^attachment;/);
  const saveNode = (node: unknown) => req('/api/contents', 'POST', { operationId: crypto.randomUUID(), type: 'blog', payload: { ...emptyBlogDraft(), body: { schemaVersion: 2, doc: { type: 'doc', content: [node] } } } });
  expect((await saveNode({ type: 'assetImage', attrs: { assetId: registration.id, alt: '' } })).status).toBe(422);
  expect((await saveNode({ type: 'paragraph', content: [{ type: 'text', text: '案内', marks: [{ type: 'assetLink', attrs: { assetId: registration.id, assetKind: 'document' } }] }] })).status).toBe(201);
});
test('rejects invalid metadata, bytes, origins, unknown assets and expired uploads', async () => {
  const good = await input();
  for (const overrides of [{ mimeType: 'image/svg+xml' }, { filename: '' }, { sha256: 'bad' }, { sizeBytes: 0 }]) expect((await req('/api/media/uploads', 'POST', { ...good, ...overrides })).status).toBe(422);
  expect((await req('/api/media/uploads', 'POST', { ...good, sizeBytes: 10 * 1024 * 1024 + 1 })).status).toBe(413);
  const registration = await (await req('/api/media/uploads', 'POST', good)).json() as any;
  expect((await send(registration.id, Buffer.alloc(png.length + 1))).status).toBe(413);
  expect((await send(registration.id, png, 'text/html')).status).toBe(415);
  expect((await f.runtime.dispatchFetch('http://localhost/api/local/media/' + registration.id, { method: 'PUT', body: png, headers: { 'Content-Type': 'image/png' } })).status).toBe(403);
  await send(registration.id, Buffer.alloc(png.length));
  expect((await req(`/api/media/${registration.id}/complete`, 'POST', {})).status).toBe(422);
  const fake = Buffer.from('<html>this is not a PNG file</html>');
  const invalid = await (await req('/api/media/uploads', 'POST', await input(fake))).json() as any;await send(invalid.id, fake);
  expect((await req(`/api/media/${invalid.id}/complete`, 'POST', {})).status).toBe(422);
  await f.db.prepare('UPDATE media_uploads SET expires_at = 0 WHERE id = ?').bind(registration.id).run();
  expect((await req(`/api/media/${registration.id}/complete`, 'POST', {})).status).toBe(410);
  expect((await req('/api/media/asset_' + '0'.repeat(32) + '/file')).status).toBe(404);
});
test('presigned production upload binds PUT, content type, expiry and a staging key', async () => {
  const env = { MEDIA: await f.runtime.getR2Bucket('MEDIA'), MEDIA_SIGNING: { accountId: 'a'.repeat(32), bucket: 'test-media', accessKeyId: 'test', secretAccessKey: 'test-secret' } };
  const response = await media(new Request('https://cms.example/api/media/uploads', { method: 'POST', body: JSON.stringify(await input()) }), f.db as any, env as any, { id: 'actor', email: 'test@example.com', name: 'Test' });
  const result = await response.json() as any;const url = new URL(result.uploadUrl);
  expect(url.pathname).toBe('/test-media/uploads/' + result.id);expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');expect(Number(url.searchParams.get('X-Amz-Expires'))).toBeLessThanOrEqual(900);expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
  expect(inspectMedia(png.buffer.slice(png.byteOffset, png.byteOffset + png.length), 'image/png')).toEqual({ width: 1, height: 1 });
});

test('registers the saved WebP under its own MIME, hash and storage key', async () => {
  const bytes = Buffer.from('UklGRjAAAABXRUJQVlA4TCQAAAAvv8NPAAfQ/wLXvf8BAUnS//9hRP8z/vOf//znP//5z3/+fwA=', 'base64');
  const body = { ...await input(bytes, 'image/webp'), filename: 'flyer.webp', displayVersion: 1 };
  const start = await req('/api/media/uploads', 'POST', body);
  expect(start.status).toBe(201);
  const { id } = await start.json() as { id: string };
  await send(id, bytes, body.mimeType);
  const result = await req('/api/media/' + id + '/complete', 'POST', {});
  expect(await result.json()).toMatchObject({ id, originalFilename: 'flyer.webp', original: {
    width: 960, height: 320, sha256: body.sha256, mimeType: 'image/webp',
    storageKey: `originals/${body.sha256.slice(0,2)}/${body.sha256}.webp`,
  } });
});

test('completion rejects wrong actor, expired upload, wrong size, hash or format without committing', async () => {
  const bucket = (await f.runtime.getR2Bucket('MEDIA')) as unknown as Required<
    import('./routes/media').MediaBucket
  >;
  for (const reason of ['actor', 'expired', 'size', 'hash', 'format']) {
    const bytes = reason === 'format' ? pdf : png;
    const registration = await req('/api/media/uploads', 'POST', await input(bytes));
    expect(registration.status).toBe(201);
    const { id } = (await registration.json()) as { id: string };
    const stored = reason === 'size' ? png.subarray(1) : reason === 'hash' ? Buffer.alloc(png.length) : bytes;
    await bucket.put('uploads/' + id, Uint8Array.from(stored).buffer);
    if (reason === 'actor')
      await f.db.prepare("UPDATE media_uploads SET actor='other-editor' WHERE id=?").bind(id).run();
    if (reason === 'expired')
      await f.db.prepare('UPDATE media_uploads SET expires_at=0 WHERE id=?').bind(id).run();
    const result = await req('/api/media/' + id + '/complete', 'POST', {});
    expect(result.status, reason).toBe(reason === 'actor' ? 403 : reason === 'expired' ? 410 : 422);
    if (reason === 'size' || reason === 'hash')
      expect(await result.json()).toMatchObject({ error: 'file_' + reason + '_mismatch' });
    expect(await f.db.prepare('SELECT asset_json FROM media_uploads WHERE id=?').bind(id).first()).toEqual({
      asset_json: null,
    });
    expect((await req('/api/media/' + id + '/file')).status).toBe(404);
  }
  expect((await bucket.list({ prefix: 'originals/' })).objects).toHaveLength(0);
});
