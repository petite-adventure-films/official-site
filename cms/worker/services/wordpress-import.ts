// Local administrative importer only; deliberately not routed through the CMS API.
import { createHash, randomUUID } from 'node:crypto';
import { setImmediate as yieldEventLoop } from 'node:timers/promises';
import type { Database, Draft } from '../repositories/content-drafts';
import { validateBlogDraft } from '../blog-draft';
import { validateDraft } from '../event-draft';
import { validateArticleDraft } from '../article-draft';
import { validateDraftReferences } from './draft-references';

export const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function requireValue(value: unknown, code: string): asserts value {
  if (!value) throw Error(code);
}
export type Row = {
  legacyId: number;
  type: Draft['type'];
  publish: false;
  issues: unknown[];
  source: {
    recordHash: string;
    status: 'publish' | 'private' | 'draft';
    raw: unknown;
  };
  candidate: Record<string, any>;
};
type Entry = { source_id: number; row_sha256: string; content_id: string };

// Cache read-only reference checks within one preflight; retain the CMS's actual validators.
export async function referenceCache(db: Database): Promise<Database> {
  const cache = new Map<string, Promise<any>>();
  const [assets, tags, categories] = await Promise.all([
    db
      .prepare(
        'SELECT id,asset_json FROM media_uploads WHERE asset_json IS NOT NULL',
      )
      .all<{ id: string; asset_json: string }>(),
    db.prepare('SELECT id,kind FROM tags').all<{ id: string; kind: string }>(),
    db.prepare('SELECT id FROM blog_categories').all<{ id: string }>(),
  ]);
  for (const row of assets.results)
    cache.set(
      JSON.stringify([
        'SELECT asset_json FROM media_uploads WHERE id = ? AND asset_json IS NOT NULL',
        [row.id],
      ]),
      Promise.resolve(row),
    );
  for (const row of tags.results)
    cache.set(
      JSON.stringify([
        'SELECT id FROM tags WHERE kind = ? AND id = ?',
        [row.kind, row.id],
      ]),
      Promise.resolve(row),
    );
  for (const row of categories.results)
    cache.set(
      JSON.stringify(['SELECT id FROM blog_categories WHERE id = ?', [row.id]]),
      Promise.resolve(row),
    );
  function statement(
    sql: string,
    args: unknown[] = [],
  ): ReturnType<Database['prepare']> {
    return {
      bind: (...values) => statement(sql, values),
      first<T>() {
        const key = JSON.stringify([sql, args]);
        if (!cache.has(key))
          cache.set(
            key,
            db
              .prepare(sql)
              .bind(...args)
              .first(),
          );
        return cache.get(key)! as Promise<T | null>;
      },
      all: <T>() =>
        db
          .prepare(sql)
          .bind(...args)
          .all<T>(),
      run: async () => {
        throw Error('reference_cache_is_read_only');
      },
    };
  }
  return { prepare: (sql) => statement(sql) };
}
export async function validateWordpressRow(refs: Database, row: Row) {
  requireValue(
    row.publish === false &&
      Array.isArray(row.issues) &&
      row.issues.length === 0 &&
      row.candidate &&
      ['publish', 'private', 'draft'].includes(row.source?.status) &&
      row.source.raw &&
      typeof row.source.raw === 'object' &&
      ((row.source.raw as any).legacyId ?? (row.source.raw as any).id) ===
        row.legacyId &&
      ((row.source.raw as any).sourceStatus ?? 'publish') ===
        row.source.status &&
      digest(JSON.stringify(row.source.raw)) === row.source.recordHash,
    'invalid_source',
  );
  const valid =
    row.type === 'blog'
      ? validateBlogDraft(row.candidate)
      : row.type === 'event'
        ? validateDraft(row.candidate)
        : validateArticleDraft(row.type, row.candidate);
  requireValue(valid, 'invalid_candidate');
  await validateDraftReferences(
    refs,
    row.type,
    row.candidate as Parameters<typeof validateDraftReferences>[2],
  );
}
export async function importWordpressArticles({
  db,
  bytes,
  expectedHash,
  apply = false,
  limit = 0,
  progress = (_phase: string) => {},
}: {
  db: Database;
  bytes: string;
  expectedHash: string;
  apply?: boolean;
  limit?: number;
  progress?: (phase: string) => void;
}) {
  requireValue(
    /^[a-f0-9]{64}$/.test(expectedHash) && digest(bytes) === expectedHash,
    'report_hash_mismatch',
  );
  requireValue(
    !apply || (Number.isSafeInteger(limit) && limit > 0),
    'explicit_limit_required',
  );
  const report = JSON.parse(bytes);
  requireValue(
    report.schemaVersion === 'wordpress-combined-preflight/v1' &&
      Array.isArray(report.rows) &&
      report.rows.length > 0 &&
      report.rows.length === report.summary?.total,
    'invalid_report',
  );
  const rows = report.rows as Row[];
  const ids = new Set<number>(),
    paths = new Set<string>();
  progress('references');
  const refs = await referenceCache(db);
  progress('existing');
  const existing = new Map(
    (
      await db
        .prepare(
          'SELECT source_id,row_sha256,content_id FROM wordpress_article_imports',
        )
        .all<Entry>()
    ).results.map((r) => [r.source_id, r]),
  );
  const [draftRows, linkRows] = await Promise.all([
    db
      .prepare(
        "SELECT id,type,json_extract(payload, '$.slug') AS slug FROM content_drafts",
      )
      .all<{ id: string; type: string; slug: string | null }>(),
    db
      .prepare('SELECT source_id FROM legacy_blog_links')
      .all<{ source_id: number }>(),
  ]);
  const drafts = new Map(draftRows.results.map((r) => [r.id, r]));
  const occupiedSlugs = new Set(
    draftRows.results
      .filter((r) => r.slug !== null)
      .map((r) => `${r.type}/${r.slug}`),
  );
  const linkedSources = new Set(linkRows.results.map((r) => r.source_id));
  const prepared: { row: Row; json: string; hash: string; prior?: Entry }[] =
    [];
  progress('validation');
  // Validate the entire input before committing even its first new article.
  for (const row of rows) {
    // Let proxy socket-close/keepalive events run during CPU-heavy validation.
    await yieldEventLoop();
    requireValue(
      Number.isSafeInteger(row.legacyId) &&
        row.legacyId > 0 &&
        !ids.has(row.legacyId),
      'duplicate_or_invalid_source',
    );
    ids.add(row.legacyId);
    await validateWordpressRow(refs, row);
    if (row.candidate.slug !== undefined) {
      const key = `${row.type}/${row.candidate.slug}`;
      requireValue(!paths.has(key), 'duplicate_candidate_slug');
      paths.add(key);
    }
    const json = JSON.stringify(row),
      hash = digest(json);
    let prior = existing.get(row.legacyId);
    // A concurrent importer can commit between the ledger and draft snapshots.
    if (!prior && occupiedSlugs.has(`${row.type}/${row.candidate.slug}`)) {
      prior =
        (await db
          .prepare(
            'SELECT source_id,row_sha256,content_id FROM wordpress_article_imports WHERE source_id = ?',
          )
          .bind(row.legacyId)
          .first<Entry>()) ?? undefined;
    }
    if (prior) {
      requireValue(prior.row_sha256 === hash, 'source_changed');
      requireValue(
        drafts.get(prior.content_id)?.type === row.type,
        'imported_draft_missing',
      );
    } else {
      requireValue(!linkedSources.has(row.legacyId), 'existing_legacy_copy');
      if (row.candidate.slug !== undefined)
        requireValue(
          !occupiedSlugs.has(`${row.type}/${row.candidate.slug}`),
          'existing_slug_copy',
        );
    }
    prepared.push({ row, json, hash, prior });
  }
  const result = {
    schemaVersion: 'wordpress-article-import/v1',
    reportHash: expectedHash,
    applied: apply,
    total: rows.length,
    existing: prepared.filter((p) => p.prior).length,
    created: 0,
    remaining: prepared.filter((p) => !p.prior).length,
    mappings: [] as { sourceId: number; contentId: string }[],
  };
  if (!apply) return result;
  progress('report-write');
  const { rows: _rows, ...metadata } = report;
  await db
    .prepare(
      'INSERT INTO wordpress_import_reports(report_sha256,metadata,created_at) VALUES (?,?,?) ON CONFLICT(report_sha256) DO NOTHING',
    )
    .bind(expectedHash, JSON.stringify(metadata), new Date().toISOString())
    .run();
  // The same limit always selects the same prefix: retry cannot widen its scope.
  for (const p of prepared.slice(0, limit)) {
    if (p.prior) {
      result.mappings.push({
        sourceId: p.row.legacyId,
        contentId: p.prior.content_id,
      });
      continue;
    }
    progress('article-write');
    const id = randomUUID();
    try {
      await db
        .prepare(
          `INSERT INTO wordpress_article_imports
        (source_id,record_sha256,row_sha256,report_sha256,content_id,source_status,type,source_row,imported_at)
        VALUES (?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          p.row.legacyId,
          p.row.source.recordHash,
          p.hash,
          expectedHash,
          id,
          p.row.source.status,
          p.row.type,
          p.json,
          new Date().toISOString(),
        )
        .run();
      result.created++;
      result.remaining--;
      result.mappings.push({ sourceId: p.row.legacyId, contentId: id });
    } catch (error) {
      // A committed row may have lost its response or raced with an identical import.
      const prior = await db
        .prepare(
          'SELECT source_id,row_sha256,content_id FROM wordpress_article_imports WHERE source_id = ?',
        )
        .bind(p.row.legacyId)
        .first<Entry>();
      if (prior?.row_sha256 !== p.hash)
        throw new Error('import_write_failed', { cause: error });
      result.existing++;
      result.remaining--;
      result.mappings.push({
        sourceId: p.row.legacyId,
        contentId: prior.content_id,
      });
    }
  }
  return result;
}
