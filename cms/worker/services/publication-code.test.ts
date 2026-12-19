import { expect, test } from 'vitest';
import coordinator from '../staging-builds';
import site from '../../../astro/worker/migration-site';
import type { HostedEnvironment } from './hosted-staging';
import { sha256 } from './media-files';

test('only an authenticated active build can stage the archived code for the previous Worker', async () => {
  const bytes = new TextEncoder().encode('body { color: blue }').buffer;
  const checksum = await sha256(bytes);
  const path = '_astro/Page.Abcd1234.css';
  const releaseId = crypto.randomUUID();
  const secret = 'x'.repeat(64);
  const objects = new Map<string, ArrayBuffer>();
  const db = { prepare: () => ({ bind: (claim: string) => ({
    first: async () => claim === 'active' ? { operation_id: releaseId, attempt: 1 } : null,
  }) }) };
  const media = {
    async get(key: string) {
      const data = objects.get(key);
      return data ? { size: data.byteLength, body: new Response(data).body!, arrayBuffer: async () => data } : null;
    },
    async put(key: string, data: ArrayBuffer, options: { onlyIf: { etagDoesNotMatch: string } }) {
      expect(options.onlyIf.etagDoesNotMatch).toBe('*');
      if (objects.has(key)) return null;
      objects.set(key, data);
      return {};
    },
  };
  const env = { PUBLICATION_TARGET: 'migration', STAGING_BUILD_SECRET: secret, MEDIA: media, DB: db } as unknown as HostedEnvironment;
  const upload = async (name = path, claim = 'active', data = bytes, auth = secret) =>
    (await coordinator.fetch(new Request('https://builds/code/' + name, {
      method: 'PUT', headers: { Authorization: 'Bearer ' + auth, 'X-Claim': claim,
        'X-Code-SHA256': checksum, 'Content-Length': String(data.byteLength) }, body: data,
    }), env)).status;
  expect(await upload(path, 'active', bytes, 'wrong')).toBe(401);
  expect(await upload(path, 'expired')).toBe(403);
  expect(await upload()).toBe(409);
  const id = releaseId + '-1';
  objects.set('publication-artifacts/v1/releases/' + id, new TextEncoder().encode(JSON.stringify({
    state: { releaseId: id, files: { [path]: checksum } },
  })).buffer);
  for (const invalid of ['_astro/private.html', '_astro/a.js', '_astro/Page.Abcd1234.js.map', '__cms-media/private.pdf'])
    expect(await upload(invalid)).toBe(404);
  expect(await upload('_astro/Other.Abcd1234.js')).toBe(409);
  expect(await upload(path, 'active', new ArrayBuffer(4))).toBe(400);
  expect(await upload()).toBe(201);
  expect(await upload()).toBe(200);
  const read = (method: string, local = 404) => site.fetch(new Request('https://migration/' + path, { method }), {
    ASSETS: { fetch: async () => new Response('local', { status: local }) }, MEDIA: media, DB: env.DB,
  });
  const css = await read('GET');
  expect(css.status).toBe(200);
  expect(css.headers.get('Content-Type')).toBe('text/css');
  expect(await css.text()).toBe('body { color: blue }');
  expect(await (await read('HEAD')).text()).toBe('');
  expect(await (await read('GET', 200)).text()).toBe('local');
  expect((await read('GET', 503)).status).toBe(503);
  objects.set('publication-code/v1/' + path, new ArrayBuffer(2));
  expect(await upload()).toBe(409);
});
