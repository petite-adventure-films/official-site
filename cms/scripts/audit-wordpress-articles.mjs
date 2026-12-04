import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { readFile, realpath, open } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const hash = (s) => createHash('sha256').update(s).digest('hex');
const requireValue = (v, code) => {
  if (!v) throw Error(code);
};
const equal = (a, b, code) => requireValue(isDeepStrictEqual(a, b), code);
const rows = (db, table) =>
  db.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}"`).all();
const canonical = (values) => values.map((v) => JSON.stringify(v)).sort();

// Offline comparison only. Restore disposable in-memory databases, never a live binding.
export function auditArticles({
  reportBytes,
  expectedHash,
  beforeSql,
  afterSql,
}) {
  requireValue(hash(reportBytes) === expectedHash, 'report_hash_mismatch');
  const report = JSON.parse(reportBytes);
  requireValue(
    report.schemaVersion === 'wordpress-combined-preflight/v1' &&
      report.rows.length > 0 &&
      report.rows.length === report.summary.total,
    'invalid_report',
  );
  const before = new DatabaseSync(':memory:'),
    after = new DatabaseSync(':memory:');
  try {
    for (const [db, sql] of [
      [before, beforeSql],
      [after, afterSql],
    ]) {
      db.exec(sql);
      equal(
        db
          .prepare('PRAGMA integrity_check')
          .all()
          .map((r) => r.integrity_check),
        ['ok'],
        'integrity',
      );
      equal(db.prepare('PRAGMA foreign_key_check').all(), [], 'foreign_keys');
    }
    const tables = (db) =>
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all()
        .map((r) => r.name);
    equal(tables(before), tables(after), 'table_set_changed');
    const changed = new Set([
      'content_drafts',
      'wordpress_article_imports',
      'wordpress_import_reports',
    ]);
    for (const table of tables(before)) {
      if (!changed.has(table))
        equal(
          canonical(rows(before, table)),
          canonical(rows(after, table)),
          'unrelated_table_changed',
        );
    }
    for (const table of [
      'publication_state',
      'publication_operations',
      'publication_revisions',
      'legacy_blog_links',
    ]) {
      requireValue(
        rows(after, table).length === 0,
        'publication_or_ownership_present',
      );
    }
    for (const [table, key] of [
      ['content_drafts', 'id'],
      ['wordpress_article_imports', 'source_id'],
      ['wordpress_import_reports', 'report_sha256'],
    ]) {
      const current = new Map(rows(after, table).map((r) => [r[key], r]));
      for (const prior of rows(before, table))
        equal(current.get(prior[key]), prior, 'existing_row_changed');
    }
    const imports = rows(after, 'wordpress_article_imports');
    const drafts = new Map(rows(after, 'content_drafts').map((r) => [r.id, r]));
    requireValue(
      imports.length === report.rows.length &&
        drafts.size === report.rows.length,
      'article_count_mismatch',
    );
    const expected = new Map(report.rows.map((r) => [r.legacyId, r]));
    requireValue(expected.size === report.rows.length, 'duplicate_source');
    const byType = {},
      bySourceStatus = {},
      contentIds = new Set();
    for (const entry of imports) {
      const row = expected.get(entry.source_id);
      requireValue(
        row && row.publish === false && row.issues.length === 0,
        'unexpected_source',
      );
      equal(JSON.parse(entry.source_row), row, 'source_row_mismatch');
      requireValue(
        entry.row_sha256 === hash(JSON.stringify(row)) &&
          entry.record_sha256 === hash(JSON.stringify(row.source.raw)) &&
          entry.record_sha256 === row.source.recordHash &&
          entry.report_sha256 === expectedHash &&
          entry.type === row.type &&
          entry.source_status === row.source.status,
        'provenance_mismatch',
      );
      const draft = drafts.get(entry.content_id);
      requireValue(
        draft && !contentIds.has(entry.content_id),
        'draft_mapping_mismatch',
      );
      contentIds.add(entry.content_id);
      equal(JSON.parse(draft.payload), row.candidate, 'candidate_mismatch');
      requireValue(
        draft.version === 1 &&
          draft.type === row.type &&
          draft.payload_schema_version === `${row.type}-draft/v1` &&
          draft.created_at === entry.imported_at &&
          draft.updated_at === entry.imported_at &&
          draft.created_by === 'wordpress-migration-v1' &&
          draft.updated_by === 'wordpress-migration-v1',
        'draft_metadata_mismatch',
      );
      byType[row.type] = (byType[row.type] ?? 0) + 1;
      bySourceStatus[row.source.status] =
        (bySourceStatus[row.source.status] ?? 0) + 1;
    }
    const storedReports = rows(after, 'wordpress_import_reports');
    requireValue(
      storedReports.length === 1 &&
        storedReports[0].report_sha256 === expectedHash,
      'report_metadata_mismatch',
    );
    const { rows: ignored, ...metadata } = report;
    equal(
      JSON.parse(storedReports[0].metadata),
      metadata,
      'report_metadata_mismatch',
    );
    return {
      schemaVersion: 'wordpress-article-audit/v1',
      total: imports.length,
      byType,
      bySourceStatus,
      existingUnchanged: rows(before, 'content_drafts').length,
      unrelatedTablesUnchanged: tables(before).length - changed.size,
      publicationCount: 0,
      reportHash: expectedHash,
      beforeHash: hash(beforeSql),
      afterHash: hash(afterSql),
      restoredIntegrity: true,
      foreignKeyViolations: 0,
    };
  } finally {
    before.close();
    after.close();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [reportArg, beforeArg, afterArg, outputArg, expectedHash, ...extra] =
      process.argv.slice(2);
    requireValue(
      extra.length === 0 && /^[a-f0-9]{64}$/.test(expectedHash ?? ''),
      'usage',
    );
    const local = await realpath(
      fileURLToPath(new URL('../../.local', import.meta.url)),
    );
    const inputs = await Promise.all(
      [reportArg, beforeArg, afterArg].map((p) => realpath(resolve(p))),
    );
    const output = resolve(outputArg);
    requireValue(
      [...inputs, await realpath(dirname(output))].every(
        (p) => p === local || p.startsWith(local + sep),
      ),
      'local_paths_required',
    );
    const [reportBytes, beforeSql, afterSql] = await Promise.all(
      inputs.map((p) => readFile(p, 'utf8')),
    );
    const result = auditArticles({
      reportBytes,
      beforeSql,
      afterSql,
      expectedHash,
    });
    const handle = await open(output, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(result, null, 2) + '\n');
    } finally {
      await handle.close();
    }
    console.log(JSON.stringify(result));
  } catch {
    console.error(
      'WordPress offline article audit failed; no live database was changed.',
    );
    process.exitCode = 1;
  }
}
