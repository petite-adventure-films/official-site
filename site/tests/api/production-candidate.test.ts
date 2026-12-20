// @vitest-environment node
import { expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { productionCandidate } from '../../worker/production-candidate';

const id = 'asset_' + 'a'.repeat(32);
const body = Uint8Array.from([7, 1, 9]).buffer;
const sha256 = createHash('sha256').update(new Uint8Array(body)).digest('hex');
const origin = 'https://www.petiteadventurefilms.com';
const path = '/__cms-media/' + id + '.png';
const legacy = '/wp/wp-content/uploads/2015/image.png';
function fixture() {
  const worker = productionCandidate({ [id]: { sha256, extension: 'png' } });
  const object = { size: body.byteLength, arrayBuffer: () => Promise.resolve(body) };
  const get = vi.fn(() => Promise.resolve(object));
  const row = {
    asset_id: id,
    sha256,
    asset_json: JSON.stringify({
      id,
      original: {
        mimeType: 'image/png',
        sizeBytes: body.byteLength,
        sha256,
        storageKey: 'originals/' + sha256.slice(0, 2) + '/' + sha256 + '.png',
      },
    }),
  };
  const first = vi.fn((): Promise<typeof row | null> => Promise.resolve(row));
  const assets = vi.fn(() => Promise.resolve(new Response('page')));
  const env = {
    ASSETS: { fetch: assets },
    DB: { prepare: () => ({ bind: () => ({ first: <T>() => first() as Promise<T | null> }) }) },
    MEDIA: { get },
  };
  return {
    get,
    first,
    assets,
    request: (url: string, method = 'GET') =>
      worker.fetch(new Request(new URL(url, origin), { method }), env),
  };
}
test('candidate serves exact grants and redirects known WordPress paths only to the same host', async () => {
  const { request, first, get } = fixture();
  const redirect = await request(legacy + '?ignored=1');
  expect(redirect.status).toBe(301);
  const target = origin + '/media/' + id + '.png';
  expect(redirect.headers.get('Location')).toBe(target);
  expect((await request(target)).status).toBe(200);
  const response = await request(path);
  expect(response.status).toBe(200);
  expect(await response.arrayBuffer()).toEqual(body);
  expect(get).toHaveBeenCalledWith('originals/' + sha256.slice(0, 2) + '/' + sha256 + '.png');
  expect((await request(path, 'HEAD')).body).toBeNull();
  first.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  expect((await request(legacy)).status).toBe(404);
  get.mockResolvedValueOnce({ size: 3, arrayBuffer: () => Promise.resolve(new ArrayBuffer(3)) });
  expect((await request(path)).status).toBe(503);
});
test('unpublished IDs, wrong types, unknown renditions and API requests cannot fall through to HTML', async () => {
  const { request, get, assets } = fixture();
  for (const url of [
    path.replace(id, 'asset_' + 'b'.repeat(32)),
    path.replace('png', 'pdf'),
    path.replace('.png', '.' + sha256 + '.webp'),
    '/__cms-media/publication.json',
    '/%5f_cms-media/publication.json',
    '/api/contact',
    '/api/stripe/checkout',
    '/stripe/notify_payment_succeeded.php',
  ])
    expect((await request(url)).status).toBe(404);
  expect((await request('https://example.org' + path)).status).toBe(403);
  expect((await request(path, 'POST')).status).toBe(405);
  expect(get).not.toHaveBeenCalled();
  expect(assets).not.toHaveBeenCalled();
  expect((await request('/blog/')).status).toBe(200);
});

test('only the three www POST endpoints reach FORMS with the required headers and raw body', async () => {
  const worker = productionCandidate({});
  const forward = vi.fn(async (_request: Request) => new Response(null, { status: 202 }));
  const env = { FORMS: { fetch: forward } } as unknown as Parameters<typeof worker.fetch>[1];
  const post = (url: string) =>
    new Request(new URL(url, origin), {
      method: 'POST',
      headers: {
        Cookie: 'private',
        Authorization: 'private',
        Origin: origin,
        'Content-Type': 'application/json',
        'Stripe-Signature': 'signature',
        'X-Submission-Id': 'id',
        'X-Turnstile-Token': 'token',
      },
      body: ' { "test": "本文" }\n',
    });
  for (const route of [
    '/api/contact',
    '/api/stripe/checkout',
    '/stripe/notify_payment_succeeded.php',
  ]) {
    expect((await worker.fetch(post(route), env)).status).toBe(202);
    const sent = forward.mock.calls.at(-1)![0];
    expect(sent.url).toBe(origin + route);
    expect(sent.method).toBe('POST');
    expect(sent.redirect).toBe('manual');
    expect(await sent.text()).toBe(' { "test": "本文" }\n');
    expect(Object.fromEntries(sent.headers)).toEqual(
      route.startsWith('/stripe/')
        ? { 'content-type': 'application/json', 'stripe-signature': 'signature' }
        : {
            'content-type': 'application/json',
            origin,
            'x-submission-id': 'id',
            'x-turnstile-token': 'token',
          },
    );
  }
  expect((await worker.fetch(post('https://example.org/api/contact'), env)).status).toBe(403);
  expect((await worker.fetch(post('/api/contact/'), env)).status).toBe(405);
  expect(forward).toHaveBeenCalledTimes(3);
  forward.mockRejectedValueOnce(new Error('offline'));
  expect((await worker.fetch(post('/api/contact'), env)).status).toBe(503);
  expect((await fixture().request('/api/contact', 'POST')).status).toBe(503);
});
