import { linkImportedRoute } from './imported-routes';
import { PublicationUrls } from './publication-urls';
import { readFile, readdir } from 'node:fs/promises';
import { unstable_splitSqlQuery } from 'wrangler';
import { beforeEach, afterEach, expect, test } from 'vitest';
import { createWorkerFixture } from '../../src/testing/fixtures';
import { emptyBlogDraft } from '../../src/features/blog/draft';
import { digest, importWordpressArticles } from './wordpress-import';
import { applyWordpressDelta } from './wordpress-delta';
import { importedPublicationDates } from './imported-publication-dates';
let fixture: Awaited<ReturnType<typeof createWorkerFixture>>;
const capture = {
  origin: 'https://petiteadventurefilms.com',
  ...Object.fromEntries(
    ['publish', 'private', 'draft'].map((s) => [
      s,
      { at: '2026-12-06T00:00:00Z', sha256: 'a'.repeat(64) },
    ]),
  ),
};
function row(id = 1, status = 'publish', title = 'original') {
  const raw = { id, sourceStatus: status, title };
  return {
    legacyId: id,
    type: 'blog' as const,
    publish: false as const,
    issues: [],
    source: {
      raw,
      status: status as 'publish' | 'private' | 'draft',
      recordHash: digest(JSON.stringify(raw)),
      published: '2020/01/01',
      path: `/source-${id}/`,
      anchor: null,
    },
    candidate: { ...emptyBlogDraft(), title, slug: `source-${id}` },
  };
}
const run = (
  rows = [row(1, 'publish', 'updated')],
  apply = false,
  options: Record<string, any> = {},
) => {
  const bytes = JSON.stringify({
    schemaVersion: 'wordpress-delta/v1',
    capture,
    assets: [],
    rows,
  });
  return applyWordpressDelta({
    db: fixture.db,
    bytes,
    expectedHash: digest(bytes),
    apply,
    limit: rows.length,
    ...options,
  });
};
const count = async (table: string) =>
  (await fixture.db
    .prepare(`SELECT count(*) n FROM ${table}`)
    .first<{ n: number }>())!.n;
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
  const bytes = JSON.stringify({
    schemaVersion: 'wordpress-combined-preflight/v1',
    summary: { total: 1 },
    rows: [row()],
  });
  await importWordpressArticles({
    db: fixture.db,
    bytes,
    expectedHash: digest(bytes),
    apply: true,
    limit: 1,
  });
});
afterEach(async () => fixture?.dispose());
test('preflight is read-only; updates/additions retain originals and stable replay', async () => {
  expect(
    (await run([row(1, 'publish', 'updated'), row(2, 'private')])).summary,
  ).toMatchObject({ added: 1, updated: 1, applied: 0 });
  expect(await count('wordpress_article_updates')).toBe(0);
  expect(
    (await run([row(1, 'publish', 'updated'), row(2, 'private')], true)).summary
      .applied,
  ).toBe(2);
  expect(
    (await run([row(1, 'publish', 'updated'), row(2, 'private')], true))
      .summary,
  ).toMatchObject({ replay: 1, unchanged: 1, applied: 0 });
  const original = await fixture.db
    .prepare(
      'SELECT source_row FROM wordpress_article_imports WHERE source_id=1',
    )
    .first<{ source_row: string }>();
  expect(JSON.parse(original!.source_row)).toEqual(row());
  expect(await count('content_drafts')).toBe(2);
  expect(await count('publication_state')).toBe(0);
  const dates = await importedPublicationDates(
    fixture.db,
    (await fixture.db
      .prepare(
        'SELECT content_id FROM wordpress_current_imports WHERE source_id=1',
      )
      .first<{ content_id: string }>())!.content_id,
  );
  expect([...dates.values()]).toEqual(['2020-01-01T00:00:00.000Z']);
});
test('status change stays private, missing input is not deletion, source history retained', async () => {
  await run([row(2, 'draft')], true);
  const result = await run([row(2, 'private')], true);
  expect(result.summary.statusChanged).toBe(1);
  expect(
    (await fixture.db
      .prepare(
        'SELECT source_status FROM wordpress_current_imports WHERE source_id=2',
      )
      .first())!.source_status,
  ).toBe('private');
  expect(await count('wordpress_article_updates')).toBe(1);
  expect((await run([row(1)], true)).summary.missing).toBe(1);
  expect(await count('content_drafts')).toBe(2);
  await expect(
    fixture.db.prepare('DELETE FROM wordpress_article_updates').run(),
  ).rejects.toThrow();
  await expect(
    fixture.db
      .prepare(
        `INSERT INTO publication_operations(id,actor_id,operation_id,fingerprint,content_id,draft_version,expected_publication_version,payload,draft_snapshot,content_hash,state,created_at)
 SELECT 'op','actor','op','hash',content_id,2,0,'{}','{}','hash','ready','now' FROM wordpress_current_imports WHERE source_id=2`,
      )
      .run(),
  ).rejects.toThrow();
});
test('CMS edit or type/route changes and wrong input hash stop before any write', async () => {
  await fixture.db
    .prepare(
      "UPDATE content_drafts SET payload=json_set(payload,'$.title','edited'),version=version+1",
    )
    .run();
  await expect(run([row(2), row(1, 'publish', 'new')], true)).rejects.toThrow(
    'cms_edit_conflict',
  );
  expect(await count('content_drafts')).toBe(1);
  expect(await count('wordpress_article_updates')).toBe(0);
  await expect(
    run(undefined, true, { expectedHash: '0'.repeat(64) }),
  ).rejects.toThrow('input_hash');
});
test('atomic CAS rejects concurrent save and rolls back the history insert', async () => {
  const original = fixture.db;
  let raced = false;
  const db = {
    prepare(sql: string) {
      const st = original.prepare(sql);
      if (!sql.startsWith('INSERT INTO wordpress_article_updates')) return st;
      return {
        ...st,
        bind(...args: any[]) {
          const bound = st.bind(...args);
          return {
            bind: () => bound,
            first: () => bound.first(),
            all: () => bound.all(),
            async run() {
              if (!raced) {
                raced = true;
                await original
                  .prepare('UPDATE content_drafts SET version=version+1')
                  .run();
              }
              return bound.run();
            },
          };
        },
      };
    },
  };
  await expect(run(undefined, true, { db })).rejects.toThrow(
    'delta_write_conflict',
  );
  expect(await count('wordpress_article_updates')).toBe(0);
});
test('committed response loss is resolved by immutable operation identity', async () => {
  const original = fixture.db;
  const db = {
    prepare(sql: string) {
      const st = original.prepare(sql);
      if (!sql.startsWith('INSERT INTO wordpress_article_updates')) return st;
      return {
        ...st,
        bind(...args: any[]) {
          const bound = st.bind(...args);
          return {
            bind: () => bound,
            first: () => bound.first(),
            all: () => bound.all(),
            async run() {
              await bound.run();
              throw Error('response_lost');
            },
          };
        },
      };
    },
  };
  expect((await run(undefined, true, { db })).summary.applied).toBe(1);
  expect(await count('wordpress_article_updates')).toBe(1);
  expect((await run(undefined, true)).summary.replay).toBe(1);
});
test('published-to-private requires confirmed withdrawal; no misleading state update', async () => {
  const id = (await fixture.db
    .prepare('SELECT content_id FROM wordpress_article_imports')
    .first<{ content_id: string }>())!.content_id;
  await fixture.db
    .prepare(
      "INSERT INTO publication_revisions(id,content_id,version,payload,content_hash,published_at,published_by) VALUES ('rev',?,1,'{}','hash','now','actor')",
    )
    .bind(id)
    .run();
  await fixture.db
    .prepare("INSERT INTO publication_state VALUES (?,1,'rev','hash')")
    .bind(id)
    .run();
  await expect(run([row(1, 'private')], true)).rejects.toThrow(
    'withdrawal_required',
  );
  expect(await count('wordpress_article_updates')).toBe(0);
  expect(await count('publication_state')).toBe(1);
});
test('fixed-prefix restart and subsequent update preserve all versions', async () => {
  const rows = [row(1, 'publish', 'v2'), row(2)];
  expect((await run(rows, true, { limit: 1 })).summary.applied).toBe(1);
  expect((await run(rows, true)).summary.applied).toBe(1);
  expect((await run([row(1, 'publish', 'v3')], true)).summary.applied).toBe(1);
  expect(await count('wordpress_article_updates')).toBe(2);
  expect((await run(rows, true)).summary.applied).toBe(0);
  const current = await fixture.db
    .prepare(
      'SELECT source_row FROM wordpress_current_imports WHERE source_id=1',
    )
    .first<{ source_row: string }>();
  expect(JSON.parse(current!.source_row).candidate.title).toBe('v3');
});
test('capture, source hash, duplicate rows and changed origin route are rejected', async () => {
  const bad = row();
  bad.source.recordHash = '0'.repeat(64);
  await expect(run([bad], true)).rejects.toThrow('invalid_source');
  await expect(run([row(), row()], true)).rejects.toThrow('duplicate');
  const moved = row(1, 'publish', 'new');
  moved.source.path = '/new/';
  await expect(run([moved], true)).rejects.toThrow(
    'original_route_registration_required',
  );
  const bytes = JSON.stringify({
    schemaVersion: 'wordpress-delta/v1',
    rows: [row()],
    capture: {},
    assets: [],
  });
  await expect(
    applyWordpressDelta({ db: fixture.db, bytes, expectedHash: digest(bytes) }),
  ).rejects.toThrow('capture_required');
  expect(await count('wordpress_article_updates')).toBe(0);
});
test('unconfirmed or changed media bytes cannot enter an update', async () => {
  const asset = {
    id: 'missing',
    sha256: 'a'.repeat(64),
    sizeBytes: 1,
    verifiedAt: '2026-12-06T00:00:00Z',
  };
  const bytes = JSON.stringify({
    schemaVersion: 'wordpress-delta/v1',
    rows: [row()],
    capture,
    assets: [asset],
  });
  await expect(
    applyWordpressDelta({
      db: fixture.db,
      bytes,
      expectedHash: digest(bytes),
      apply: true,
      limit: 1,
    }),
  ).rejects.toThrow('asset_not_confirmed');
});
test('editing then restoring the original payload still requires conflict resolution', async () => {
  await fixture.db.prepare('UPDATE content_drafts SET version=version+2').run();
  await expect(run(undefined, true)).rejects.toThrow('cms_edit_conflict');
});
test('same URL with changed bytes stops until source ledger is reconciled', async () => {
  const original = { sha256: 'a'.repeat(64), sizeBytes: 1 };
  await fixture.db
    .prepare(
      "INSERT INTO media_uploads VALUES ('asset','actor','op','{}','now',0,?)",
    )
    .bind(JSON.stringify({ original }))
    .run();
  const testInput = async (sha256: string) => {
    const bytes = JSON.stringify({
      schemaVersion: 'wordpress-delta/v1',
      rows: [row()],
      capture,
      assets: [
        {
          id: 'asset',
          sha256,
          sizeBytes: 1,
          verifiedAt: '2026-12-06T00:00:00Z',
          sourceUrls: [
            'https://petiteadventurefilms.com/wp/wp-content/uploads/example.png',
          ],
        },
      ],
    });
    return applyWordpressDelta({
      db: fixture.db,
      bytes,
      expectedHash: digest(bytes),
      apply: true,
      limit: 1,
    });
  };
  await expect(testInput('b'.repeat(64))).rejects.toThrow(
    'asset_bytes_changed',
  );
  await expect(testInput('a'.repeat(64))).rejects.toThrow(
    'media_source_reconciliation_required',
  );
  expect(await count('wordpress_article_updates')).toBe(0);
});

test('changed source URL retains old route, atomically adds alias, and replays', async () => {
  const prior = await fixture.db
    .prepare(
      'SELECT content_id,row_sha256 FROM wordpress_article_imports WHERE source_id=1',
    )
    .first<{ content_id: string; row_sha256: string }>();
  await linkImportedRoute(fixture.db, 1, prior!.row_sha256, true);
  const moved = row(1, 'publish', 'new');
  moved.source.path = '/renamed-source/';
  moved.candidate.slug = 'renamed-source';
  expect((await run([moved], true)).summary.applied).toBe(1);
  const plan = await new PublicationUrls(fixture.db).plan(
    prior!.content_id,
    'local-blog/renamed-source',
  );
  expect(plan.redirects).toContainEqual({
    from: '/source-1/',
    to: '/renamed-source/',
  });
  expect((await run([moved], true)).summary.applied).toBe(0);
  const current = await fixture.db
    .prepare(
      'SELECT row_sha256 FROM wordpress_current_imports WHERE source_id=1',
    )
    .first<{ row_sha256: string }>();
  expect(
    (await linkImportedRoute(fixture.db, 1, current!.row_sha256, true))
      .old_slug,
  ).toBe('local-blog/source-1');
});
test('initially private record can acquire a public route without publishing', async () => {
  await run([row(2, 'private')], true);
  expect((await run([row(2, 'publish')], true)).summary.applied).toBe(1);
  expect(
    await fixture.db
      .prepare('SELECT 1 FROM wordpress_route_links WHERE source_id=2')
      .first(),
  ).not.toBeNull();
  expect(await count('publication_state')).toBe(0);
});
test('failure adding a changed route rolls back article and provenance together', async () => {
  const prior = await fixture.db
    .prepare(
      'SELECT content_id,row_sha256 FROM wordpress_article_imports WHERE source_id=1',
    )
    .first<{ content_id: string; row_sha256: string }>();
  await linkImportedRoute(fixture.db, 1, prior!.row_sha256, true);
  await fixture.db
    .prepare(
      "CREATE TRIGGER interrupt_route BEFORE INSERT ON wordpress_route_aliases BEGIN SELECT RAISE(ABORT,'injected_route_failure'); END",
    )
    .run();
  const moved = row(1, 'publish', 'new');
  moved.source.path = '/renamed-source/';
  moved.candidate.slug = 'renamed-source';
  await expect(run([moved], true)).rejects.toThrow('delta_write_conflict');
  expect(await count('wordpress_article_updates')).toBe(0);
  const draft = await fixture.db
    .prepare('SELECT version,payload FROM content_drafts WHERE id=?')
    .bind(prior!.content_id)
    .first<{ version: number; payload: string }>();
  expect(draft!.version).toBe(1);
  expect(JSON.parse(draft!.payload).slug).toBe('source-1');
  expect(
    await fixture.db
      .prepare(
        "SELECT 1 FROM event_url_owners WHERE slug='local-blog/renamed-source'",
      )
      .first(),
  ).toBeNull();
});
