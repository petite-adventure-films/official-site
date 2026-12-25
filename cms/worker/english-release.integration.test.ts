import { MigrationEnglish } from './adapters/migration-english';
import { EnglishPublication } from './services/english-publication';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import { unstable_splitSqlQuery } from 'wrangler';
import { createWorkerFixture } from '../src/testing/fixtures';
import { emptyBlogDraft } from '../src/features/blog/draft';

test('private preview, bilingual release, independent edits, withdrawal and Japanese republication', async () => {
  const module = '../scripts/publication-runner.mjs';
  const { startPublicationRunner } = await import(module);
  const root = await mkdtemp(join(tmpdir(), 'cms-english-'));
  const runner = await startPublicationRunner(root, { controlPort: 0, sitePort: 0 });
  const fixture = await createWorkerFixture('local', {
    LOCAL_PUBLICATION: '1',
    LOCAL_PUBLICATION_PORT: new URL(runner.controlOrigin).port,
    LOCAL_SITE_PORT: new URL(runner.siteOrigin).port,
  });
  const request = (url: string, body?: unknown) =>
    fixture.runtime.dispatchFetch('http://localhost' + url, {
      method: body ? 'POST' : 'GET',
      headers: { Origin: 'http://127.0.0.1:5174', 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  async function json(url: string, body?: unknown) {
    const response = await request(url, body);
    const result = (await response.json()) as any;
    expect(response.ok, url + ' ' + JSON.stringify(result).slice(0, 220)).toBe(true);
    return result;
  }
  async function settle(url: string, input: object) {
    const operation = await json(url, input);
    for (let i = 0; i < 150; i++) {
      const result = await json(url);
      expect(result.operation?.state, JSON.stringify(result)).not.toBe('failed');
      if (result.operation?.state === 'succeeded') {
        expect(result.operation.id).toBe(operation.id);
        return result;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw Error('release timed out');
  }
  async function page(path: string, status = 200) {
    const response = await fetch(runner.siteOrigin + path);
    expect(response.status, path).toBe(status);
    return response.text();
  }
  const text = (title: string) => ({
    title,
    body: {
      schemaVersion: 2,
      doc: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Body ' + title }] }],
      },
    },
  });
  try {
    for (const file of (await readdir(new URL('../migrations/', import.meta.url)))
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      const sql = await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8');
      await fixture.db.batch(
        unstable_splitSqlQuery(sql).map((statement) => fixture.db.prepare(statement)),
      );
    }
    const payload = {
      ...emptyBlogDraft(),
      ...text('日本語記事'),
      categoryId: '2879',
      slug: 'translation-test',
    };
    const saved = await json('/api/contents', {
      type: 'blog',
      operationId: crypto.randomUUID(),
      payload,
    });
    const base = '/api/contents/' + saved.id;
    const en = base + '/english',
      publish = en + '/publication',
      jp = base + '/publication';
    const ja = async (withdraw = false) =>
      settle(jp, {
        expectedVersion: 1,
        expectedPublicationVersion: (await json(jp)).version,
        operationId: crypto.randomUUID(),
        ...(withdraw ? { action: 'withdraw' } : {}),
      });
    await json(en, {
      action: 'configure',
      enabled: true,
      expectedVersion: 0,
      operationId: crypto.randomUUID(),
    });
    const save = async (title: string) => {
      const state = await json(en);
      return json(en, {
        action: 'save',
        payload: text(title),
        sourceRevision: state.publishedRevision,
        expectedVersion: state.version,
        operationId: crypto.randomUUID(),
      });
    };
    const issue = async (action: 'publish' | 'withdraw') => {
      const state = await json(en);
      return {
        action,
        expectedVersion: state.version,
        operationId: crypto.randomUUID(),
        sourceRevision: state.publishedRevision,
        previousId: (await json(publish)).live?.id ?? null,
      };
    };
    await save('Private text');
    const preview = await json(en + '/preview', { expectedVersion: 2 });
    expect(preview.html).toContain('Body Private text');
    expect(preview.html).toContain('lang="en"');
    expect(preview.html).not.toContain('<script');
    expect(preview.html).toContain('Content-Security-Policy');
    await page('/en/cms-preview/', 404);
    await ja();
    expect(await page('/translation-test/')).not.toContain('hreflang="en"');
    await page('/en/translation-test/', 404);
    expect((await request(publish, await issue('publish'))).status).toBe(422);
    await save('English title');
    const first = await issue('publish');
    const published = await settle(publish, first);
    expect(published.live.url).toBe(runner.siteOrigin + '/en/translation-test/');
    expect((await json(publish, first)).id).toBe(published.live.id);
    expect(await page('/en/translation-test/')).toContain('Body English title');
    expect(await page('/translation-test/')).toContain('hreflang="en"');
    expect(await page('/en/blog/')).toContain('English title');
    expect(
      (
        await request(en, {
          action: 'configure',
          enabled: false,
          expectedVersion: 3,
          operationId: crypto.randomUUID(),
        })
      ).status,
    ).toBe(409);
    const migration = new MigrationEnglish(fixture.db, {
      fetch: async () => new Response('<head></head><h1>PAFEN_TITLE</h1>PAFEN_CONTENT'),
    });
    const readEnglish = async (path: string) =>
      (await migration.page(new Request(migration.localSiteOrigin + path))).text();
    await save('Unreleased revision');
    expect(await readEnglish('/en/blog/')).toContain('English title');
    expect(await readEnglish('/en/translation-test/')).toContain('Body English title');
    expect(await page('/en/translation-test/')).not.toContain('Unreleased revision');
    await settle(publish, await issue('publish'));
    expect(await page('/en/translation-test/')).toContain('Unreleased revision');
    await settle(publish, await issue('withdraw'));
    await page('/en/translation-test/', 404);
    await expect(readEnglish('/en/translation-test/')).rejects.toMatchObject({ status: 404 });
    expect(await readEnglish('/en/blog/')).not.toContain('Unreleased revision');
    const service = new EnglishPublication(fixture.db, migration, saved.id);
    const actor = { id: 'test', name: 'Test', email: 'editor@localhost' };
    await service.start(actor, await issue('publish'));
    expect(await readEnglish('/en/translation-test/')).toContain('Unreleased revision');
    await service.start(actor, await issue('withdraw'));
    await expect(readEnglish('/en/translation-test/')).rejects.toMatchObject({ status: 404 });
    expect(await page('/en/blog/')).not.toContain('English title');
    expect(await page('/translation-test/')).not.toContain('hreflang="en"');
    expect((await json(jp)).version).toBe(1);
    expect((await json(en)).draft.title).toBe('Unreleased revision');
    await settle(publish, await issue('publish'));
    expect(await page('/en/translation-test/')).toContain('Unreleased revision');
    await ja(true);
    await page('/translation-test/', 404);
    await page('/en/translation-test/', 404);
    expect((await json(publish)).live).toBeNull();
    await ja();
    await page('/translation-test/');
    await page('/en/translation-test/', 404);
  } finally {
    await fixture.dispose();
    await runner.close();
    await rm(root, { recursive: true, force: true });
  }
}, 150000);
