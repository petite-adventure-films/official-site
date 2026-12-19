import { readFile, readdir } from 'node:fs/promises';
import { unstable_splitSqlQuery } from 'wrangler';
import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { createWorkerFixture } from '../../src/testing/fixtures';
import { ContentDraftRepository } from '../repositories/content-drafts';
import { emptyBlogDraft } from '../../src/features/blog/draft';
import { PublicationService } from './publication';
import { buildPublicationManifest } from './publication-manifest';
import { CloudflareStagingPublication } from '../adapters/cloudflare-staging-publication';
import { HostedStaging } from './hosted-staging';
import type { MediaBucket } from '../routes/media';
let fixture: Awaited<ReturnType<typeof createWorkerFixture>>;
let coordinator: HostedStaging;
let delivery: any;
let manifest: any;
let service: PublicationService;
const versionId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const deploymentId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const releaseHash = 'a'.repeat(64);
const fetcher = vi.fn<typeof fetch>();
beforeEach(async () => {
  fixture = await createWorkerFixture();
  const dir = new URL('../../migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(file, dir), 'utf8');
    await fixture.db.batch(unstable_splitSqlQuery(sql).map(s => fixture.db.prepare(s)));
  }
  const drafts = new ContentDraftRepository(fixture.db);
  const draft = await drafts.save({ actor:'test', operationId:crypto.randomUUID(), type:'blog', payload: { ...emptyBlogDraft(), title:'固定候補', slug:'hosted-test', categoryId:'1' } });
  service = new PublicationService(fixture.db);
  const op = await service.prepare({ actor:'test',operationId:crypto.randomUUID(),contentId:draft.id,expectedVersion:1,expectedPublicationVersion:0 },true);
  await service.deliver(op.id, { deploy:async d => { delivery = d; return {status:'unknown'}; },inspect:async () => ({status:'unknown'}) });
  const media = await fixture.runtime.getR2Bucket('MEDIA') as unknown as MediaBucket;
  manifest = await buildPublicationManifest(fixture.db, media, delivery);
  fetcher.mockReset().mockResolvedValue(Response.json({}));
  coordinator = new HostedStaging({ DB:fixture.db, MEDIA:media, STAGING_SITE_ACCESS_ID:'test', STAGING_SITE_ACCESS_SECRET:'test' }, fetcher);
});
afterEach(async () => { await fixture.dispose(); });
async function enqueue() { return coordinator.fetch(new Request('https://internal/deploy',{method:'POST',body:JSON.stringify(manifest)})); }
test('the hosted adapter stores the original serialized candidate without a deploy Request', async () => {
  const media = await fixture.runtime.getR2Bucket('MEDIA') as unknown as MediaBucket;
  const request = vi.spyOn(coordinator, 'fetch');
  const adapter = new CloudflareStagingPublication(fixture.db, media, coordinator, { id: 'test', secret: 'test' });
  expect(await adapter.deploy(delivery)).toEqual({ status: 'unknown' });
  expect(request.mock.calls.map(([call]) => new URL(call.url).pathname)).toEqual(['/inspect']);
  const job = await fixture.db.prepare('SELECT manifest_key FROM hosted_staging_jobs').first<{ manifest_key: string }>();
  const object = await media.get(job!.manifest_key);
  expect(await new Response(object!.body).text()).toBe(JSON.stringify(manifest));
  expect((await coordinator.claim())!.manifest).toEqual(manifest);
});
test('concurrent enqueue and claims preserve one immutable candidate and one execution', async () => {
  await Promise.all([enqueue(),enqueue()]);
  const claims = (await Promise.all([coordinator.claim(),coordinator.claim()])).filter(Boolean);
  expect(claims).toHaveLength(1);
  expect(claims[0]!.manifest).toEqual(manifest);
  manifest.blogs[0].content.title = '差し替え禁止';
  await enqueue();
  expect(await coordinator.claim()).toBeNull();
});
test('activation permit is single use and failure after permit cannot unblock another publication', async () => {
  await enqueue(); const claim = (await coordinator.claim())!;
  expect(await coordinator.report('activate',{...claim, token:crypto.randomUUID(),versionId,releaseHash})).toBe(false);
  expect(await coordinator.report('activate',{...claim,versionId,releaseHash})).toBe(true);
  expect(await coordinator.report('activate',{...claim,versionId,releaseHash})).toBe(false);
  expect(await coordinator.report('fail',claim)).toBe(false);
  await coordinator.reconcile();
  expect((await service.get(delivery.operationId)).state).toBe('unknown');
});
test('wrong live release cannot confirm; exact release settles history without a browser', async () => {
  await enqueue(); const claim = (await coordinator.claim())!;
  await coordinator.report('activate',{...claim,versionId,releaseHash});
  const report = {...claim,versionId,releaseHash,deploymentId};
  expect(await coordinator.report('succeed', report)).toBe(false);
  fetcher.mockImplementation(async () => Response.json({releaseId:`${delivery.operationId}-1`,hash:releaseHash}));
  expect(await coordinator.report('succeed',report)).toBe(true);
  await coordinator.reconcile();
  expect((await service.get(delivery.operationId)).state).toBe('succeeded');
  expect(await service.history(delivery.contentId)).toHaveLength(1);
  await coordinator.reconcile();
  expect(await service.history(delivery.contentId)).toHaveLength(1);
});
test('an interrupted attempt preserves history and cannot activate after retry', async () => {
  await enqueue(); const claim = (await coordinator.claim())!;
  expect(await coordinator.report('fail',claim)).toBe(true);
  await coordinator.reconcile();
  expect((await service.get(delivery.operationId)).state).toBe('failed');
  expect(await service.history(delivery.contentId)).toHaveLength(0);

  await service.retry(delivery.operationId);
  await service.deliver(delivery.operationId, { deploy:async candidate => {
    expect(candidate.payload).toEqual(delivery.payload);
    expect(candidate.hash).toBe(delivery.hash);
    manifest = { ...manifest, delivery: candidate };
    expect((await enqueue()).ok).toBe(true);
    return {status:'unknown'};
  }, inspect:async () => ({status:'unknown'}) });
  const retry = (await coordinator.claim())!;
  expect(retry.attempt).toBe(claim.attempt + 1);
  expect(await coordinator.report('activate',{...claim,versionId,releaseHash})).toBe(false);
  expect(await coordinator.report('activate',{...retry,versionId,releaseHash})).toBe(true);
  fetcher.mockImplementation(async () => Response.json({releaseId:`${retry.operationId}-${retry.attempt}`,hash:releaseHash}));
  expect(await coordinator.report('succeed',{...retry,versionId,releaseHash,deploymentId})).toBe(true);
  await coordinator.reconcile();
  expect((await service.get(delivery.operationId)).state).toBe('succeeded');
  expect(await service.history(delivery.contentId)).toHaveLength(1);
});

test('event candidate is queued and confirmed through the hosted route without publishing later edits', async () => {
  const { emptyDraft } = await import('../../src/features/events/draft');
  // Release the fixture's blog attempt before starting a different publication.
  await enqueue(); const first = (await coordinator.claim())!;
  await coordinator.report('fail', first); await coordinator.reconcile();
  const drafts = new ContentDraftRepository(fixture.db);
  await fixture.db.prepare("INSERT INTO tags (id, kind, name) VALUES ('event-film-test', 'film', '作品'), ('event-category-test', 'event', '上映会')").run();
  const saved = await drafts.save({ actor: 'test', operationId: crypto.randomUUID(), type: 'event', payload: { ...emptyDraft(), filmTagIds: ['event-film-test'], eventTagIds: ['event-category-test'], title: 'イベント候補', startDate: '2026-11-22', venue: '会場', slug: 'hosted-event' } });
  const op = await service.prepare({ actor: 'test', operationId: crypto.randomUUID(), contentId: saved.id, expectedVersion: 1, expectedPublicationVersion: 0 });
  let eventDelivery: any;
  await service.deliver(op.id, { deploy: async d => { eventDelivery = d; return { status: 'unknown' }; }, inspect: async () => ({ status: 'unknown' }) });
  const media = await fixture.runtime.getR2Bucket('MEDIA') as unknown as MediaBucket;
  const eventManifest = await buildPublicationManifest(fixture.db, media, eventDelivery);
  expect(eventManifest.snapshot.filmTags).toEqual([{ id: 'event-film-test', name: '作品' }]);
  expect(eventManifest.snapshot.eventTags).toEqual([{ id: 'event-category-test', name: '上映会' }]);
  expect((await coordinator.fetch(new Request('https://internal/deploy', { method: 'POST', body: JSON.stringify(eventManifest) }))).ok).toBe(true);
  await drafts.save({ actor: 'test', operationId: crypto.randomUUID(), target: { id: saved.id, expectedVersion: 1 }, payload: { ...saved.payload, title: '配信中の編集' } });
  const claim = (await coordinator.claim())!;
  expect(claim.manifest.snapshot.events[0].payload.title).toBe('イベント候補');
  expect(await service.history(saved.id)).toHaveLength(0);
  expect(await coordinator.report('activate', { ...claim, versionId, releaseHash })).toBe(true);
  fetcher.mockImplementation(async () => Response.json({ releaseId: `${op.id}-1`, hash: releaseHash }));
  expect(await coordinator.report('succeed', { ...claim, versionId, releaseHash, deploymentId })).toBe(true);
  await coordinator.reconcile();
  expect((await service.get(op.id)).state).toBe('succeeded');
  expect(await service.history(saved.id)).toHaveLength(1);
  expect((await drafts.get(saved.id))?.payload.title).toBe('配信中の編集');
});

test('migration report and reconciliation both verify the dedicated site', async () => {
  const media = await fixture.runtime.getR2Bucket('MEDIA') as unknown as MediaBucket;
  coordinator = new HostedStaging({ DB: fixture.db, MEDIA: media, PUBLICATION_TARGET: 'migration',
    STAGING_SITE_ACCESS_ID: 'migration', STAGING_SITE_ACCESS_SECRET: 'dedicated' }, fetcher);
  await enqueue(); const claim = (await coordinator.claim())!;
  expect(await coordinator.report('activate', { ...claim, versionId, releaseHash })).toBe(true);
  fetcher.mockImplementation(async () => Response.json({ releaseId: `${delivery.operationId}-1`, hash: releaseHash }));
  expect(await coordinator.report('succeed', { ...claim, versionId, releaseHash, deploymentId })).toBe(true);
  await coordinator.reconcile();
  expect((await service.get(delivery.operationId)).state).toBe('succeeded');
  expect(fetcher).toHaveBeenCalledTimes(2);
  for (const [url] of fetcher.mock.calls) expect(new URL(String(url)).origin).toBe('https://paf-site-migration.petiteadventurefilms2.workers.dev');
});

test('migration dispatch retries after throttle without claiming or changing a queued candidate', async () => {
  const media = await fixture.runtime.getR2Bucket('MEDIA') as unknown as MediaBucket;
  coordinator = new HostedStaging({ DB: fixture.db, MEDIA: media, PUBLICATION_TARGET: 'migration', MIGRATION_ACTIONS_TOKEN: 'dedicated' }, fetcher);
  fetcher.mockResolvedValue(new Response(null, { status: 403 }));
  await expect(enqueue()).rejects.toThrow('publication_trigger_rejected');
  expect(fetcher).toHaveBeenCalledTimes(1);
  await coordinator.trigger();
  expect(fetcher).toHaveBeenCalledTimes(1);
  await fixture.db.prepare('UPDATE hosted_staging_jobs SET hook_requested_at = 0').run();
  fetcher.mockResolvedValue(new Response(null, { status: 204 }));
  await coordinator.trigger();
  expect(fetcher).toHaveBeenCalledTimes(2);
  const request = fetcher.mock.calls[1][0] as Request;
  expect(await request.json()).toEqual({ ref: 'version-4' });
  const claim = await coordinator.claim();
  expect(claim?.manifest).toEqual(manifest);
  expect(await coordinator.claim()).toBeNull();
});

test('activation rejects a changed live release and accepts its pinned base only once', async () => {
  await enqueue();
  const claim = (await coordinator.claim())!;
  const baseMarker = { releaseId: `${crypto.randomUUID()}-1`, hash: 'b'.repeat(64), artifactsHash: 'c'.repeat(64) };
  const report = { ...claim, versionId, releaseHash, baseMarker };
  fetcher.mockImplementation(async () => Response.json({ ...baseMarker, artifactsHash: 'd'.repeat(64) }));
  expect(await coordinator.report('activate', report)).toBe(false);
  fetcher.mockImplementation(async () => Response.json(baseMarker));
  expect(await coordinator.report('activate', report)).toBe(true);
  expect(await coordinator.report('activate', report)).toBe(false);
});

test('a migration edit freezes one article against the last confirmed release', async () => {
  await enqueue();
  const first = (await coordinator.claim())!;
  expect(await coordinator.report('activate', { ...first, versionId, releaseHash })).toBe(true);
  fetcher.mockImplementation(async () => Response.json({ releaseId: `${first.operationId}-1`, hash: releaseHash }));
  expect(await coordinator.report('succeed', { ...first, versionId, releaseHash, deploymentId })).toBe(true);
  await coordinator.reconcile();
  const drafts = new ContentDraftRepository(fixture.db);
  const published = (await drafts.get(delivery.contentId))!;
  const saved = await drafts.save({
    actor: 'test', operationId: crypto.randomUUID(), target: { id: published.id, expectedVersion: published.version },
    payload: { ...emptyBlogDraft(), title: '変更候補', slug: 'hosted-test', categoryId: '1' },
  });
  const operation = await service.prepare({
    actor: 'test', operationId: crypto.randomUUID(), contentId: saved.id,
    expectedVersion: saved.version, expectedPublicationVersion: 1,
  }, true);
  await service.deliver(operation.id, {
    async deploy(candidate) {
      const delta = await buildPublicationManifest(fixture.db, undefined, candidate, 'migration', true);
      expect(delta.delta).toEqual({ previousPath: '/hosted-test/', buildDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), base: { releaseId: `${first.operationId}-1`, hash: releaseHash } });
      expect(delta.blogs).toHaveLength(1);
      expect(delta.blogs[0]?.content.title).toBe('変更候補');
      expect(delta.assets).toEqual([]);
      const response = await coordinator.fetch(new Request('https://internal/deploy', { method: 'POST', body: JSON.stringify(delta) }));
      expect(response.ok).toBe(true);
      return { status: 'unknown' };
    },
    async inspect() { return { status: 'unknown' }; },
  });
  const claim = (await coordinator.claim())!;
  expect(claim.manifest.blogs).toHaveLength(1);
  expect(claim.manifest.delta.base.releaseId).toBe(`${first.operationId}-1`);
});

test('production confirms the exact sealed candidate through the private site binding', async () => {
  const media = await fixture.runtime.getR2Bucket('MEDIA') as unknown as MediaBucket;
  const site = { fetch: vi.fn(async (_request: Request) => Response.json({})) };
  const production = new HostedStaging({
    DB:fixture.db, MEDIA:media, PUBLICATION_TARGET:'production', PRODUCTION_PUBLICATION:'enabled',
    PRODUCTION_ACTIONS_TOKEN:'prod-only', PRODUCTION_SITE:site,
  },fetcher);
  const adapter = production.productionAdapter();
  expect(await adapter.deploy(delivery)).toEqual({status:'unknown'});
  const request = fetcher.mock.calls[0][0] as Request;
  expect(request.url).toBe('https://api.github.com/repos/petite-adventure-films/official-site/actions/workflows/production-publication.yml/dispatches');
  expect(request.headers.get('Authorization')).toBe('Bearer prod-only');
  expect(await request.json()).toEqual({ref:'version-4'});
  const claim = (await production.claim())!;
  expect(claim.manifest.taxonomy).toBeDefined();
  expect(await production.claim()).toBeNull();
  const input = {...claim, versionId, releaseHash, deploymentId,artifactsHash:'b'.repeat(64)};
  expect(await production.report('activate',{...input,baseMarker:{}})).toBe(false);
  expect(await production.report('activate',input)).toBe(true);
  expect(await production.report('activate',input)).toBe(false);
  expect(await production.report('fail',input)).toBe(false);
  const marker = {releaseId:delivery.operationId+'-1',hash:releaseHash,artifactsHash:input.artifactsHash,candidateHash:claim.candidateHash};
  for(const field of Object.keys(marker)){
    site.fetch.mockResolvedValueOnce(Response.json({...marker,[field]:'wrong'}));
    expect(await production.report('succeed',input)).toBe(false);
    expect(await adapter.inspect(delivery)).toEqual({status:'unknown'});
  }
  site.fetch.mockResolvedValueOnce(Response.json(marker));
  expect(await production.report('succeed',input)).toBe(true);
  expect(site.fetch.mock.calls[0][0].url).toBe('https://www.petiteadventurefilms.com/__release.json');
  await production.reconcile();
  expect((await service.get(delivery.operationId)).state).toBe('succeeded');
  expect(await service.history(delivery.contentId)).toHaveLength(1);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
