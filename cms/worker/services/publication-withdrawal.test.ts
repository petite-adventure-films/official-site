import { readFile, readdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { unstable_splitSqlQuery } from 'wrangler';
import { beforeEach, afterEach, test, expect } from 'vitest';
import { createWorkerFixture } from '../../src/testing/fixtures';
import { emptyBlogDraft } from '../../src/features/blog/draft';
import { digest, importWordpressArticles } from './wordpress-import';
import { PublicationService, type Delivery } from './publication';
import { linkImportedRoute } from './imported-routes';
import { applyWordpressDelta } from './wordpress-delta';
import { buildPublicationManifest } from './publication-manifest';
let fixture: Awaited<ReturnType<typeof createWorkerFixture>>,
  service: PublicationService,
  id: string;
beforeEach(async ({ task }) => {
  fixture = await createWorkerFixture('local');
  for (const name of (
    await readdir(new URL('../../migrations/', import.meta.url))
  )
    .filter((n) => n.endsWith('.sql'))
    .sort())
    await fixture.db.batch(
      unstable_splitSqlQuery(
        await readFile(
          new URL(`../../migrations/${name}`, import.meta.url),
          'utf8',
        ),
      ).map((s) => fixture.db.prepare(s)),
    );
  const category = (await fixture.db
    .prepare('SELECT id FROM blog_categories LIMIT 1')
    .first<{ id: string }>())!.id;
  const raw = { id: 18053, sourceStatus: 'publish' };
  const bytes = JSON.stringify({
    schemaVersion: 'wordpress-combined-preflight/v1',
    summary: { total: 1 },
    rows: [
      {
        legacyId: raw.id,
        type: 'blog',
        publish: false,
        issues: [],
        source: {
          raw,
          recordHash: digest(JSON.stringify(raw)),
          status: 'publish',
          published: '2020/01/01',
          path: '/2026_civil_video_ws/',
          anchor: null,
        },
        candidate: {
          ...emptyBlogDraft(),
          categoryId: category,
          title: 'withdraw fixture',
          slug: '2026_civil_video_ws',
          body: {
            schemaVersion: 2,
            doc: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'fixture body' }],
                },
              ],
            },
          },
        },
      },
    ],
  });
  id = (
    await importWordpressArticles({
      db: fixture.db,
      bytes,
      expectedHash: digest(bytes),
      apply: true,
      limit: 1,
    })
  ).mappings[0].contentId;
  const imported = await fixture.db
    .prepare(
      'SELECT row_sha256 FROM wordpress_current_imports WHERE content_id=?',
    )
    .bind(id)
    .first<{ row_sha256: string }>();
  await linkImportedRoute(fixture.db, 18053, imported!.row_sha256, true);
  service = new PublicationService(fixture.db);
  if (!task.name.startsWith('legacy-only')) {
    const op = await service.prepare(request(0), true);
    await service.deliver(op.id, confirmed);
  }
});
afterEach(async () => fixture?.dispose());
const request = (version = 1) => ({
  actor: 'test',
  operationId: crypto.randomUUID(),
  contentId: id,
  expectedVersion: 1,
  expectedPublicationVersion: version,
});
const success = (d: Delivery) => ({
  status: 'succeeded' as const,
  operationId: d.operationId,
  attempt: d.attempt,
  hash: d.hash,
  receipt: 'verified-fixture',
});
const confirmed = {
  supportsLocalBlog: true,
  deploy: async (d: Delivery) => success(d),
  inspect: async (d: Delivery) => success(d),
};
test('unknown leaves publication active; confirmation hides it without destroying history; republish works', async () => {
  const input = request();
  const op = await service.prepareWithdrawal(input);
  expect((await service.prepareWithdrawal(input)).id).toBe(op.id);
  await service.deliver(op.id, {
    ...confirmed,
    deploy: async () => ({ status: 'unknown' }),
  });
  expect(
    await fixture.db.prepare('SELECT 1 FROM active_publications').first(),
  ).not.toBeNull();
  await service.reconcile(op.id, confirmed);
  expect(
    await fixture.db.prepare('SELECT 1 FROM active_publications').first(),
  ).toBeNull();
  expect((await service.history(id)).length).toBe(1);
  expect((await service.prepareWithdrawal(input)).id).toBe(op.id);
  const republish = await service.prepare(request(), true);
  expect(republish.state).toBe('ready');
  await service.deliver(republish.id, confirmed);
  expect(
    await fixture.db.prepare('SELECT 1 FROM active_publications').first(),
  ).not.toBeNull();
  expect((await service.history(id)).length).toBe(2);
});
test('withdrawal builds a site with no target page and retains exclusions in later releases', async () => {
  const op = await service.prepareWithdrawal(request());
  let manifest: any;
  await service.deliver(op.id, {
    ...confirmed,
    deploy: async (d) => {
      manifest = await buildPublicationManifest(fixture.db, undefined, d);
      return success(d);
    },
  });
  expect(manifest.blogs).toEqual([]);
  expect(manifest.withdrawn[0].sourceId).toBe(18053);
  const dir = await mkdtemp(join(tmpdir(), 'paf-withdrawal-'));
  try {
    const path = join(dir, 'manifest.json');
    await writeFile(path, JSON.stringify(manifest));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['cms/scripts/prepare-staging-release.mjs', path],
      {
        cwd: fileURLToPath(new URL('../../../', import.meta.url)),
        env: { ...process.env, PUBLICATION_TARGET: 'migration' },
        timeout: 120000,
        maxBuffer: 4000000,
      },
    );
    const out = JSON.parse(stdout.trim()).output;
    await expect(
      readFile(join(out, '2026_civil_video_ws/index.html')),
    ).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 180000);

test('confirmed withdrawal permits private delta; subsequent publication remains blocked', async () => {
  const imported = await fixture.db
    .prepare(
      'SELECT source_row FROM wordpress_current_imports WHERE content_id=?',
    )
    .bind(id)
    .first<{ source_row: string }>();
  const row = JSON.parse(imported!.source_row);
  row.source.status = 'private';
  row.source.raw.sourceStatus = 'private';
  row.source.recordHash = digest(JSON.stringify(row.source.raw));
  const bytes = JSON.stringify({
    schemaVersion: 'wordpress-delta/v1',
    capture: {
      origin: 'https://petiteadventurefilms.com',
      ...Object.fromEntries(
        ['publish', 'private', 'draft'].map((s) => [
          s,
          { at: '2026-12-06T00:00:00Z', sha256: 'a'.repeat(64) },
        ]),
      ),
    },
    assets: [],
    rows: [row],
  });
  const apply = () =>
    applyWordpressDelta({
      db: fixture.db,
      bytes,
      expectedHash: digest(bytes),
      apply: true,
      limit: 1,
    });
  await expect(apply()).rejects.toThrow(/withdrawal_required/);
  const op = await service.prepareWithdrawal(request());
  await service.deliver(op.id, confirmed);
  expect((await apply()).summary.applied).toBe(1);
  await expect(
    service.prepare({ ...request(), expectedVersion: 2 }, true),
  ).rejects.toThrow();
  expect(
    await fixture.db.prepare('SELECT 1 FROM active_publications').first(),
  ).toBeNull();
});

test('legacy-only page must be withdrawn before a private delta despite no CMS publication', async () => {
  expect(await service.current(id)).toBeNull();
  const imported = await fixture.db
    .prepare(
      'SELECT source_row FROM wordpress_current_imports WHERE content_id=?',
    )
    .bind(id)
    .first<{ source_row: string }>();
  const row = JSON.parse(imported!.source_row);
  row.source.status = 'private';
  row.source.raw.sourceStatus = 'private';
  row.source.recordHash = digest(JSON.stringify(row.source.raw));
  const bytes = JSON.stringify({
    schemaVersion: 'wordpress-delta/v1',
    capture: {
      origin: 'https://petiteadventurefilms.com',
      ...Object.fromEntries(
        ['publish', 'private', 'draft'].map((s) => [
          s,
          { at: '2026-12-06T00:00:00Z', sha256: 'a'.repeat(64) },
        ]),
      ),
    },
    assets: [],
    rows: [row],
  });
  const apply = () =>
    applyWordpressDelta({
      db: fixture.db,
      bytes,
      expectedHash: digest(bytes),
      apply: true,
      limit: 1,
    });
  await expect(apply()).rejects.toThrow('withdrawal_required');
  const op = await service.prepareWithdrawal(request(0));
  let manifest: any;
  await service.deliver(op.id, {
    ...confirmed,
    deploy: async (d) => {
      manifest = await buildPublicationManifest(fixture.db, undefined, d);
      return success(d);
    },
  });
  const dir = await mkdtemp(join(tmpdir(), 'paf-legacy-withdraw-'));
  try {
    const path = join(dir, 'manifest.json');
    await writeFile(path, JSON.stringify(manifest));
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ['cms/scripts/prepare-staging-release.mjs', path],
      {
        cwd: fileURLToPath(new URL('../../../', import.meta.url)),
        env: { ...process.env, PUBLICATION_TARGET: 'migration' },
        timeout: 120000,
        maxBuffer: 4000000,
      },
    );
    await expect(
      readFile(
        join(
          JSON.parse(stdout.trim()).output,
          '2026_civil_video_ws/index.html',
        ),
      ),
    ).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  expect((await apply()).summary.applied).toBe(1);
  expect(await service.current(id)).toBeNull();
  expect(await service.history(id)).toEqual([]);
  const next = JSON.parse(imported!.source_row);
  next.legacyId = 900002;
  next.source.raw.id = 900002;
  next.source.recordHash = digest(JSON.stringify(next.source.raw));
  next.source.path = '/next-fixture/';
  next.candidate.slug = 'next-fixture';
  const input = JSON.stringify({
    schemaVersion: 'wordpress-combined-preflight/v1',
    summary: { total: 1 },
    rows: [next],
  });
  const added = await importWordpressArticles({
    db: fixture.db,
    bytes: input,
    expectedHash: digest(input),
    apply: true,
    limit: 1,
  });
  const nextOp = await service.prepare(
    { ...request(0), contentId: added.mappings[0].contentId },
    true,
  );
  let later: any;
  await service.deliver(nextOp.id, {
    ...confirmed,
    deploy: async (d) => {
      later = await buildPublicationManifest(fixture.db, undefined, d);
      return success(d);
    },
  });
  expect(later.withdrawn).toEqual(manifest.withdrawn);
  expect(later.blogs).toHaveLength(1);
}, 180000);

test('failed withdrawal keeps the published page and a manual retry withdraws exactly once', async () => {
  const input = request();
  const current = await service.current(id);
  const op = await service.prepareWithdrawal(input);
  const attempts: Delivery[] = [];
  const adapter = {
    ...confirmed,
    async deploy(d: Delivery) {
      attempts.push(d);
      return attempts.length === 1
        ? { ...success(d), status: 'failed' as const }
        : success(d);
    },
  };
  const active = () =>
    fixture.db.prepare('SELECT 1 FROM active_publications').first();
  expect((await service.deliver(op.id, adapter)).state).toBe('failed');
  expect(await active()).not.toBeNull();
  expect(await service.current(id)).toEqual(current);
  expect(await service.history(id)).toHaveLength(1);
  expect((await service.retry(op.id)).state).toBe('ready');
  expect((await service.deliver(op.id, adapter)).state).toBe('succeeded');
  expect(await active()).toBeNull();
  expect((await service.prepareWithdrawal(input)).id).toBe(op.id);
  expect((await service.retry(op.id)).state).toBe('succeeded');
  expect((await service.deliver(op.id, adapter)).state).toBe('succeeded');
  expect(attempts.map((d) => d.attempt)).toEqual([1, 2]);
  expect(attempts[1].hash).toBe(attempts[0].hash);
  expect(await service.history(id)).toHaveLength(1);
  expect(
    await fixture.db
      .prepare('SELECT COUNT(*) AS n FROM publication_withdrawals')
      .first(),
  ).toMatchObject({ n: 1 });
});
