import { readFile, readdir } from 'node:fs/promises';
import { unstable_splitSqlQuery } from 'wrangler';
import { test, expect } from 'vitest';
import { createWorkerFixture } from '../src/testing/fixtures';
import { blank, type Article } from '../src/features/english/editions';
import { translateBlog } from './services/translate-blog';
import { vi } from 'vitest';
test('English-only first release, autosave, selective publication, redirects and independent withdrawal', async () => {
  const f = await createWorkerFixture('local', { LOCAL_EDITION_PREVIEW: '1' });
  try {
    for (const file of (
      await readdir(new URL('../migrations/', import.meta.url))
    )
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      const sql = await readFile(
        new URL('../migrations/' + file, import.meta.url),
        'utf8',
      );
      await f.db.batch(unstable_splitSqlQuery(sql).map((s) => f.db.prepare(s)));
    }
    const id = crypto.randomUUID(),
      base = '/api/editions/' + id;
    const req = (path: string, data?: object) =>
      f.runtime.dispatchFetch('http://localhost' + path, {
        redirect: 'manual',
        method: data ? 'POST' : 'GET',
        headers: {
          Origin: 'http://127.0.0.1:8788',
          'Content-Type': 'application/json',
        },
        body: data ? JSON.stringify(data) : undefined,
      });
    let a: Article = blank(id);
    const send = async (action: string, extra: object = {}) => {
      const data = {
        action,
        operation: crypto.randomUUID(),
        version: a.version,
        ...extra,
      };
      const r = await req(base, data);
      const text = await r.text();
      expect(r.status, text.slice(0, 150)).toBe(200);
      a = JSON.parse(text);
      return data;
    };
    const copy = (title: string) => ({
      title,
      edited: '',
      body: {
        schemaVersion: 2 as const,
        doc: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Body ' + title }],
            },
          ],
        },
      },
    });
    a.draft.en = copy('First');
    a.draft.fields.categoryId = '2879';
    a.draft.fields.slug = 'unique-post';
    const op = await send('save', { draft: a.draft });
    expect((await req(base, op)).status).toBe(200);
    expect(
      (await req(base, { ...op, operation: crypto.randomUUID() })).status,
    ).toBe(409);
    expect((await req('/en/unique-post/')).status).toBe(404);
    expect(await (await req('/en/preview/?draft=' + id)).text()).toContain(
      'Body First',
    );
    await send('publish', { selected: ['en'] });
    expect(a.live.ja).toBeUndefined();
    expect((await req('/ja/unique-post/')).status).toBe(404);
    expect(await (await req('/en/unique-post/')).text()).toContain(
      'Body First',
    );
    expect(await (await req('/api/contents?type=blog')).text()).toContain(
      'First',
    );
    a.draft.ja = copy('記事');
    await send('save', { draft: a.draft });
    await send('publish', { selected: ['ja'] });
    a.draft.en = copy('Secret');
    a.draft.ja = copy('非公開');
    a.draft.fields.categoryId = '1';
    await send('save', { draft: a.draft });
    await send('publish', { selected: ['categoryId'] });
    expect(a.live.fields.categoryId).toBe('1');
    expect(a.live.en?.title).toBe('First');
    expect(a.live.ja?.title).toBe('記事');
    expect(await (await req('/en/blog/')).text()).not.toContain('Secret');
    a.draft.fields.slug = 'fresh';
    await send('save', { draft: a.draft });
    await send('publish', { selected: ['en', 'ja', 'slug'] });
    expect((await req('/en/unique-post/')).status).toBe(302);
    expect(await (await req('/ja/fresh/')).text()).toContain('/en/fresh/');
    await send('withdraw', { lang: 'ja' });
    expect(a.draft.ja?.title).toBe('非公開');
    expect((await req('/ja/fresh/')).status).toBe(404);
    expect((await req('/en/fresh/')).status).toBe(200);
    await send('withdraw', { lang: 'en' });
    expect((await req('/en/fresh/')).status).toBe(404);
    const stale = await req(base, {
      operation: crypto.randomUUID(),
      action: 'translate',
      version: a.version,
      replace: true,
    });
    expect(stale.status).toBe(503);
    expect(((await (await req(base)).json()) as Article).draft.en?.title).toBe(
      'Secret',
    );
    const ai = { run: vi.fn(async () => ({ translated_text: 'English' })) };
    const ja = copy('原稿');
    expect((await translateBlog(f.db, ai, ja)).title).toBe('English');
    await translateBlog(f.db, ai, ja);
    expect(ai.run).toHaveBeenCalledTimes(2);
  } finally {
    await f.dispose();
  }
}, 30000);
