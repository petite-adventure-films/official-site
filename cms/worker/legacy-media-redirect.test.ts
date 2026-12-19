import { expect, test } from 'vitest';
import {
  legacyMediaRedirect,
  migrationMediaOrigin,
} from './legacy-media-redirect';
import { legacyMediaPath } from '../../packages/content-schema/legacy-media-path';
import site from '../../astro/worker/migration-site';
const prefix = '/wp/wp-content/uploads/2020/01/';
const id = 'asset_' + 'a'.repeat(32),
  sha = 'b'.repeat(64);
function fixture() {
  const asset = {
    id,
    original: {
      sha256: sha,
      mimeType: 'application/pdf',
      sizeBytes: 12,
      storageKey: `originals/bb/${sha}.pdf`,
    },
  };
  let fail = false;
  const env = {
    DB: {
      prepare() {
        return {
          bind(path: string) {
            return {
              async first() {
                if (fail) throw Error('unavailable');
                return path === prefix + '資料.pdf' || path === id
                  ? {
                      asset_id: id,
                      sha256: sha,
                      asset_json: JSON.stringify(asset),
                    }
                  : null;
              },
            };
          },
        };
      },
    },
    ASSETS: {
      async fetch(request: Request) {
        if (new URL(request.url).pathname === '/__cms-media/publication.json') return new Response(null, { status: 404 });
        return new Response('existing page');
      },
    },
  };
  return {
    env: env as any,
    asset,
    fail: () => {
      fail = true;
    },
  };
}
test('normalizes Unicode and percent case once without merging path boundaries', () => {
  expect(legacyMediaPath(prefix + '%E8%B3%87%E6%96%99.pdf')).toBe(
    prefix + '資料.pdf',
  );
  expect(legacyMediaPath(prefix + '%e8%b3%87%e6%96%99.pdf')).toBe(
    prefix + '資料.pdf',
  );
  for (const value of ['%2fother', '%5cother', '%00x', '%zz', '..', '', 'a//b'])
    expect(legacyMediaPath(prefix + value)).toBeNull();
  expect(legacyMediaPath('/articles/2020/')).toBeNull();
  expect(legacyMediaPath(prefix + 'a%252Fb.pdf')).toBe(prefix + 'a%2Fb.pdf');
});

test('migration article media keeps its URL and resolves only confirmed legacy IDs to the fixed host', async () => {
  const f = fixture();
  const path = `https://site.test/__cms-media/${id}`;
  for (const method of ['GET', 'HEAD']) {
    const response = await site.fetch(new Request(`${path}.pdf?next=https://evil.test`, { method }), f.env);
    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(`${migrationMediaOrigin}/media/${id}.pdf`);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  }
  expect((await site.fetch(new Request(`${path}.jpg`), f.env)).status).toBe(404);
  const local = await site.fetch(new Request(`https://site.test/__cms-media/asset_${'c'.repeat(32)}.pdf`), f.env);
  expect(await local.text()).toBe('existing page');
  f.asset.original.sha256 = 'c'.repeat(64);
  expect((await site.fetch(new Request(`${path}.pdf`), f.env)).status).toBe(503);
});
test('GET/HEAD redirect in one hop to fixed real asset; queries cannot change the destination', async () => {
  const f = fixture();
  for (const method of ['GET', 'HEAD']) {
    const res = await legacyMediaRedirect(
      new Request(
        'https://site.test' +
          prefix +
          encodeURIComponent('資料.pdf') +
          '?next=https://evil.test',
        { method },
      ),
      f.env,
    );
    expect(res.status).toBe(301);
    expect(res.headers.get('Location')).toBe(
      `${migrationMediaOrigin}/media/${id}.pdf`,
    );
    expect(await res.text()).toBe('');
  }
  expect(
    (
      await legacyMediaRedirect(
        new Request('https://site.test' + prefix + '資料.pdf', {
          method: 'POST',
        }),
        f.env,
      )
    ).status,
  ).toBe(405);
});
test('unknown/excluded are 404, unavailable or corrupt ledger fail closed, articles remain static', async () => {
  const f = fixture();
  expect(
    (await site.fetch(new Request('https://site.test/news/'), f.env)).status,
  ).toBe(200);
  expect(
    await (
      await site.fetch(new Request('https://site.test/news/'), f.env)
    ).text(),
  ).toBe('existing page');
  expect(
    (
      await site.fetch(
        new Request('https://site.test' + prefix + 'missing.pdf'),
        f.env,
      )
    ).status,
  ).toBe(404);
  f.asset.original.sha256 = 'c'.repeat(64);
  expect(
    (
      await site.fetch(
        new Request('https://site.test' + prefix + '資料.pdf'),
        f.env,
      )
    ).status,
  ).toBe(503);
  f.fail();
  expect(
    (
      await site.fetch(
        new Request('https://site.test' + prefix + '資料.pdf'),
        f.env,
      )
    ).status,
  ).toBe(503);
});
