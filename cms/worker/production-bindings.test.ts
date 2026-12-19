import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import worker from './index';
import * as auth from './auth';

const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const env = { ...config.vars, CMS_ORIGIN: 'https://cms.example.test' };
const request = (path: string) => new Request(env.CMS_ORIGIN + path);

test('production binds isolated resources and stays offline until Access is provisioned', async () => {
  expect(config).toMatchObject({
    workers_dev: false, preview_urls: false, main: 'worker/index.ts',
    assets: { run_worker_first: true }, vars: { PUBLICATION_TARGET: 'production' },
    d1_databases: [{ binding: 'DB', database_name: 'paf-cms-production-db', migrations_dir: 'migrations' }],
    r2_buckets: [{ binding: 'MEDIA', bucket_name: 'paf-cms-production-media' }],
  });
  for (const path of ['/api/session', '/api/contents', '/cms/events', '/assets/app.js']) {
    expect((await worker.fetch(request(path), env)).status).toBe(401);
  }
});

test('production rejects cross-environment signing and never uses a test publication runner', async () => {
  const identity = vi.spyOn(auth, 'authenticate').mockResolvedValue({ id: '1', name: 'editor', email: 'editor@example.test' });
  try {
    const wrong = await worker.fetch(request('/api/session'), {
      ...env, MEDIA_BUCKET_NAME: 'paf-cms-migration-media', MEDIA_ACCOUNT_ID: config.account_id,
      MEDIA_ACCESS_KEY_ID: 'test', MEDIA_SECRET_ACCESS_KEY: 'test',
    });
    expect(wrong.status).toBe(503);
    for (const type of ['event', 'blog', 'news', 'pressCoverage', 'video']) {
      const response = await worker.fetch(request('/api/publication?type=' + type), {
        ...env, STAGING_HOSTED_PUBLICATION: 'true', PUBLICATION: { supportsLocalBlog: true },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ enabled: false });
    }
  } finally { identity.mockRestore(); }
});
