import { expect, test, vi } from 'vitest';
import worker from './staging-builds';
import type { HostedEnvironment } from './services/hosted-staging';
import { HostedStaging } from './services/hosted-staging';
const env = { STAGING_BUILD_SECRET:'x'.repeat(64) } as HostedEnvironment;
test('build endpoints reject anonymous and incorrect credentials before touching storage', async () => {
  for (const authorization of ['', 'Bearer incorrect']) {
    const result = await worker.fetch(new Request('https://builds/claim',{method:'POST',headers:{Authorization:authorization}}), env);
    expect(result.status).toBe(401);
  }
});
test('build credential grants no public enqueue or CMS editing endpoint', async () => {
  for (const path of ['/deploy','/api/contents','/inspect']) {
    const result = await worker.fetch(new Request(`https://builds${path}`,{method:'POST',headers:{Authorization:`Bearer ${env.STAGING_BUILD_SECRET}`}}), env);
    expect(result.status).toBe(404);
  }
});
test('missing credentials fails closed', async () => {
  const result = await worker.fetch(new Request('https://builds/claim',{method:'POST'}), {} as HostedEnvironment);
  expect(result.status).toBe(503);
});
test('a granted activation permit is not hidden by an unrelated reconciliation failure', async () => {
  const report = vi.spyOn(HostedStaging.prototype, 'report').mockResolvedValue(true);
  const reconcile = vi.spyOn(HostedStaging.prototype, 'reconcile').mockRejectedValue(new Error('unrelated'));
  try {
    const response = await worker.fetch(new Request('https://builds/activate', {
      method: 'POST', headers: { Authorization: `Bearer ${env.STAGING_BUILD_SECRET}` }, body: '{}',
    }), env);
    expect(response.status).toBe(200);
    expect(report).toHaveBeenCalledWith('activate', {});
    expect(reconcile).not.toHaveBeenCalled();
  } finally { vi.restoreAllMocks(); }
});

test('the migration coordinator stores private checksum-addressed chunks immutably', async () => {
  const objects = new Map<string, ArrayBuffer>();
  const migrationEnv = { ...env, PUBLICATION_TARGET: 'migration', MEDIA: {
    async get(key: string) {
      const bytes = objects.get(key);
      return bytes ? { size: bytes.byteLength, body: new Response(bytes).body! } : null;
    },
    async put(key: string, bytes: ArrayBuffer) { objects.set(key, bytes); },
  } };
  const body = 'artifact';
  const checksum = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))).toString('hex');
  const url = `https://builds/artifacts/blobs/${checksum}`;
  const headers = { Authorization: `Bearer ${env.STAGING_BUILD_SECRET}` };
  const write = (value: string) => new Request(url, { method: 'PUT', headers: { ...headers, 'Content-Length': String(value.length) }, body: value });
  expect((await worker.fetch(new Request(url), migrationEnv)).status).toBe(401);
  expect((await worker.fetch(write('wrong'), migrationEnv)).status).toBe(400);
  expect((await worker.fetch(write(body), migrationEnv)).status).toBe(201);
  expect((await worker.fetch(write('different'), migrationEnv)).status).toBe(200);
  expect(await (await worker.fetch(new Request(url, { headers }), migrationEnv)).text()).toBe(body);
  expect(objects.size).toBe(1);
});

test('production coordinator needs explicit enablement, dedicated authentication and site binding', async () => {
  const prod = {...env, PUBLICATION_TARGET:'production',PRODUCTION_PUBLICATION:'enabled',
    PRODUCTION_SITE:{fetch:async () => Response.json({})}, PRODUCTION_BUILD_SECRET:'p'.repeat(64)};
  const req = (host='paf-publication-production.petiteadventurefilms2.workers.dev') =>
    new Request('https://'+host+'/claim',{method:'POST',headers:{Authorization:'Bearer '+env.STAGING_BUILD_SECRET}});
  expect((await worker.fetch(req(),prod)).status).toBe(401);
  expect((await worker.fetch(req('other.example'),prod)).status).toBe(503);
  for(const change of [{PRODUCTION_SITE:undefined},{PRODUCTION_BUILD_SECRET:undefined},{PRODUCTION_PUBLICATION:'disabled'}])
    expect((await worker.fetch(req(),{...prod,...change})).status).toBe(503);
});
