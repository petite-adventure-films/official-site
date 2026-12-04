import { readFile, readdir } from 'node:fs/promises';
import { unstable_splitSqlQuery } from 'wrangler';
import { beforeEach, afterEach, expect, test } from 'vitest';
import { createWorkerFixture } from '../../src/testing/fixtures';
import { emptyBlogDraft } from '../../src/features/blog/draft';
import {
  ContentDraftRepository,
  type Database,
} from '../repositories/content-drafts';
import { digest, importWordpressArticles } from './wordpress-import';
let fixture: Awaited<ReturnType<typeof createWorkerFixture>>;
beforeEach(async () => {
  fixture = await createWorkerFixture('local');
  for (const file of (
    await readdir(new URL('../../migrations/', import.meta.url))
  )
    .filter((f) => f.endsWith('.sql'))
    .sort())
    await fixture.db.batch(
      unstable_splitSqlQuery(
        await readFile(
          new URL(`../../migrations/${file}`, import.meta.url),
          'utf8',
        ),
      ).map((s) => fixture.db.prepare(s)),
    );
});
afterEach(async () => {
  await fixture?.dispose();
});
function report(count = 3) {
  return {
    schemaVersion: 'wordpress-combined-preflight/v1',
    summary: { total: count },
    rows: Array.from({ length: count }, (_, i) => {
      const raw = {
        id: 900000 + i,
        sourceStatus: ['publish', 'private', 'draft'][i % 3],
        content: '原文を保全',
      };
      return {
        legacyId: raw.id,
        type: 'blog',
        publish: false,
        issues: [],
        source: {
          raw,
          recordHash: digest(JSON.stringify(raw)),
          status: ['publish', 'private', 'draft'][i % 3],
        },
        candidate: {
          ...emptyBlogDraft(),
          title: '移行テスト',
          slug: `import-${i}`,
        },
      };
    }),
  };
}
const run = (
  value = report(),
  options: { apply?: boolean; limit?: number; db?: Database } = {},
) => {
  const bytes = JSON.stringify(value);
  return importWordpressArticles({
    db: fixture.db,
    bytes,
    expectedHash: digest(bytes),
    ...options,
  });
};
const count = async (table: string) =>
  (await fixture.db
    .prepare(`SELECT count(*) AS n FROM ${table}`)
    .first<{ n: number }>())!.n;
test('preflights without writes; resumes in bounded batches, preserving raw states and stable IDs', async () => {
  expect(await run()).toMatchObject({ created: 0, remaining: 3 });
  expect(await count('wordpress_import_reports')).toBe(0);
  const first = await run(report(), { apply: true, limit: 1 });
  expect(first.created).toBe(1);
  const retry = await run(report(), { apply: true, limit: 1 });
  expect(retry.created).toBe(0);
  expect(retry.mappings).toEqual(first.mappings);
  expect(await count('content_drafts')).toBe(1);
  const second = await run(report(), { apply: true, limit: 3 });
  expect(second).toMatchObject({ created: 2, existing: 1, remaining: 0 });
  const replay = await run(report(), { apply: true, limit: 3 });
  expect(replay).toMatchObject({ created: 0, existing: 3, remaining: 0 });
  expect(replay.mappings).toEqual(second.mappings);
  expect(await count('content_drafts')).toBe(3);
  expect(await count('publication_operations')).toBe(0);
  expect(await count('legacy_blog_links')).toBe(0);
  const rows: { source_row: string; source_status: string }[] = (
    await fixture.db
      .prepare(
        'SELECT source_row,source_status FROM wordpress_article_imports ORDER BY source_id',
      )
      .all<{ source_row: string; source_status: string }>()
  ).results;
  expect(rows.map((r) => r.source_status)).toEqual([
    'publish',
    'private',
    'draft',
  ]);
  expect(rows.map((r) => JSON.parse(r.source_row))).toEqual(report().rows);
});
test('response loss, concurrency and replay after editing do not duplicate or overwrite', async () => {
  let lost = false;
  const db: Database = {
    prepare(sql) {
      const st = fixture.db.prepare(sql);
      return {
        bind(...args: unknown[]) {
          const bound = st.bind(...args);
          return {
            bind: () => bound,
            first: () => bound.first(),
            all: () => bound.all(),
            async run() {
              const r = await bound.run();
              if (
                sql.startsWith('INSERT INTO wordpress_article_imports') &&
                !lost
              ) {
                lost = true;
                throw Error('lost_response');
              }
              return r;
            },
          };
        },
        first: () => st.first(),
        all: () => st.all(),
        run: () => st.run(),
      };
    },
  };
  const first = await run(report(3), { apply: true, limit: 1, db });
  expect(await count('content_drafts')).toBe(1);
  expect(first.remaining).toBe(2);
  expect(first.mappings).toHaveLength(1);
  const repo = new ContentDraftRepository(fixture.db);
  const id = first.mappings[0].contentId;
  const payload = { ...report(1).rows[0].candidate, title: '編集後' };
  await repo.save({
    actor: 'editor',
    operationId: crypto.randomUUID(),
    type: 'blog',
    payload,
    target: { id, expectedVersion: 1 },
  });
  await Promise.all([
    run(report(1), { apply: true, limit: 1 }),
    run(report(1), { apply: true, limit: 1 }),
  ]);
  expect((await repo.get(id))?.payload.title).toBe('編集後');
  expect(await count('content_drafts')).toBe(1);
});
test('a failed draft insertion rolls back its ledger; retry creates it exactly once', async () => {
  await fixture.db.exec(
    "CREATE TRIGGER fail_import BEFORE INSERT ON content_drafts BEGIN SELECT RAISE(ABORT,'test_failure'); END;",
  );
  await expect(run(report(1), { apply: true, limit: 1 })).rejects.toThrow();
  expect(await count('wordpress_article_imports')).toBe(0);
  await fixture.db.exec('DROP TRIGGER fail_import;');
  await run(report(1), { apply: true, limit: 1 });
  expect(await count('content_drafts')).toBe(1);
});
test('rejects changed source/candidate before importing any new row; protects existing copies', async () => {
  await run(report(1), { apply: true, limit: 1 });
  const changed = report();
  changed.rows[0].candidate.title = '差分';
  await expect(run(changed, { apply: true, limit: 3 })).rejects.toThrow(
    'source_changed',
  );
  expect(await count('content_drafts')).toBe(1);
  const repo = new ContentDraftRepository(fixture.db);
  await repo.save({
    actor: 'editor',
    operationId: crypto.randomUUID(),
    type: 'blog',
    payload: report().rows[1].candidate,
  });
  await expect(run(report(), { apply: true, limit: 3 })).rejects.toThrow(
    'existing_slug_copy',
  );
  expect(await count('content_drafts')).toBe(2);
});
test('fails closed for hash, publish, missing asset, duplicate IDs and unknown tags', async () => {
  await expect(
    importWordpressArticles({
      db: fixture.db,
      bytes: '{}',
      expectedHash: '0'.repeat(64),
    }),
  ).rejects.toThrow('report_hash_mismatch');
  for (const mutate of [
    (r: any) => (r.rows[0].publish = true),
    (r: any) => (r.rows[0].source.raw.content = '変更'),
    (r: any) => (r.rows[0].candidate.filmTagIds = ['missing']),
    (r: any) => (r.rows[1].legacyId = r.rows[0].legacyId),
    (r: any) =>
      (r.rows[0].candidate.body.doc.content = [
        {
          type: 'assetImage',
          attrs: { assetId: 'asset_' + 'a'.repeat(32), alt: '' },
        },
      ]),
  ]) {
    const r = report();
    mutate(r);
    await expect(run(r, { apply: true, limit: 3 })).rejects.toThrow();
  }
  expect(await count('content_drafts')).toBe(0);
});

test('concurrent first imports converge on one ID and the ledger is immutable', async () => {
  const [a, b] = await Promise.all([
    run(report(1), { apply: true, limit: 1 }),
    run(report(1), { apply: true, limit: 1 }),
  ]);
  expect(a.mappings).toEqual(b.mappings);
  expect(await count('content_drafts')).toBe(1);
  await expect(
    fixture.db
      .prepare("UPDATE wordpress_article_imports SET source_status='private'")
      .run(),
  ).rejects.toThrow();
  await expect(
    fixture.db.prepare('DELETE FROM wordpress_article_imports').run(),
  ).rejects.toThrow();
});

test.skipIf(!process.env.WP_COMBINED_REPORT || !process.env.WP_ASSET_MAP)(
  'imports and replays the complete local report without publishing or losing provenance',
  async () => {
    try {
      const bytes = await readFile(process.env.WP_COMBINED_REPORT!, 'utf8');
      const report = JSON.parse(bytes);
      const assets = JSON.parse(
        await readFile(process.env.WP_ASSET_MAP!, 'utf8'),
      ).assets;
      for (let i = 0; i < assets.length; i += 100)
        await fixture.db.batch(
          assets
            .slice(i, i + 100)
            .map((a: any) =>
              fixture.db
                .prepare(
                  "INSERT INTO media_uploads VALUES (?, 'test', ?, '{}', '2026-12-01', 0, ?)",
                )
                .bind(a.id, a.id, JSON.stringify(a)),
            ),
        );
      const input = {
        db: fixture.db,
        bytes,
        expectedHash: digest(bytes),
        apply: true,
        limit: 864,
      };
      const first = await importWordpressArticles({ ...input, limit: 5 });
      const rest = await importWordpressArticles(input);
      const replay = await importWordpressArticles(input);
      expect(first.created).toBe(5);
      expect(rest.created).toBe(859);
      expect(replay.created).toBe(0);
      expect(replay.remaining).toBe(0);
      expect(
        JSON.stringify(rest.mappings) === JSON.stringify(replay.mappings),
      ).toBe(true);
      const saved = (
        await fixture.db
          .prepare(
            'SELECT i.source_id,i.source_row,d.payload FROM wordpress_article_imports i JOIN content_drafts d ON d.id=i.content_id',
          )
          .all()
      ).results;
      expect(saved.length).toBe(864);
      for (const row of report.rows) {
        const actual = saved.find((s: any) => s.source_id === row.legacyId);
        expect(actual.source_row === JSON.stringify(row)).toBe(true);
        expect(
          JSON.stringify(JSON.parse(actual.payload)) ===
            JSON.stringify(row.candidate),
        ).toBe(true);
      }
      expect(await count('publication_operations')).toBe(0);
      expect(await count('publication_state')).toBe(0);
      expect(await count('legacy_blog_links')).toBe(0);
    } catch {
      throw Error('actual_import_verification_failed');
    }
  },
  180000,
);
