import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { auditArticles } from './audit-wordpress-articles.mjs';
const hash = (s) => createHash('sha256').update(s).digest('hex');
const quote = (s) => "'" + String(s).replaceAll("'", "''") + "'";
const schema = `
CREATE TABLE content_drafts(id TEXT,version INTEGER,type TEXT,payload_schema_version TEXT,payload TEXT,created_at TEXT,updated_at TEXT,created_by TEXT,updated_by TEXT);
CREATE TABLE wordpress_article_imports(source_id INTEGER,record_sha256 TEXT,row_sha256 TEXT,report_sha256 TEXT,content_id TEXT,source_status TEXT,type TEXT,source_row TEXT,imported_at TEXT);
CREATE TABLE wordpress_import_reports(report_sha256 TEXT,metadata TEXT,created_at TEXT);
CREATE TABLE media_uploads(id TEXT);
CREATE TABLE publication_state(id TEXT);
CREATE TABLE publication_operations(id TEXT);
CREATE TABLE publication_revisions(id TEXT);
CREATE TABLE legacy_blog_links(id TEXT);
INSERT INTO media_uploads VALUES ('asset-1');
`;
function fixture() {
  const raw = { id: 1, title: 'Synthetic' };
  const row = {
    legacyId: 1,
    type: 'blog',
    publish: false,
    issues: [],
    source: { raw, status: 'publish', recordHash: hash(JSON.stringify(raw)) },
    candidate: { title: 'Synthetic', body: [] },
  };
  const metadata = {
    schemaVersion: 'wordpress-combined-preflight/v1',
    summary: { total: 1 },
  };
  const reportBytes = JSON.stringify({ ...metadata, rows: [row] });
  const expectedHash = hash(reportBytes);
  const sql = `INSERT INTO wordpress_import_reports VALUES (${quote(expectedHash)},${quote(JSON.stringify(metadata))},'now');
 INSERT INTO wordpress_article_imports VALUES (1,${quote(row.source.recordHash)},${quote(hash(JSON.stringify(row)))},${quote(expectedHash)},'cms-1','publish','blog',${quote(JSON.stringify(row))},'now');
 INSERT INTO content_drafts VALUES ('cms-1',1,'blog','blog-draft/v1',${quote(JSON.stringify(row.candidate))},'now','now','wordpress-migration-v1','wordpress-migration-v1');`;
  return {
    reportBytes,
    expectedHash,
    beforeSql: schema,
    afterSql: schema + sql,
  };
}
test('restores and compares complete source and candidate without publishing', () => {
  const f = fixture();
  const result = auditArticles(f);
  assert.equal(result.total, 1);
  assert.equal(result.publicationCount, 0);
  assert.deepEqual(result.bySourceStatus, { publish: 1 });
  assert.equal(
    auditArticles({ ...f, beforeSql: f.afterSql }).existingUnchanged,
    1,
  );
});
for (const [name, sql, error] of [
  [
    'payload corruption',
    "UPDATE content_drafts SET payload='{}'",
    /candidate_mismatch/,
  ],
  [
    'source status corruption',
    "UPDATE wordpress_article_imports SET source_status='private'",
    /provenance_mismatch/,
  ],
  [
    'raw hash corruption',
    "UPDATE wordpress_article_imports SET record_sha256='bad'",
    /provenance_mismatch/,
  ],
  ['missing draft', 'DELETE FROM content_drafts', /article_count_mismatch/],
  [
    'unexpected article',
    "INSERT INTO content_drafts SELECT 'extra',version,type,payload_schema_version,payload,created_at,updated_at,created_by,updated_by FROM content_drafts",
    /article_count_mismatch/,
  ],
  [
    'changed attachment',
    'DELETE FROM media_uploads',
    /unrelated_table_changed/,
  ],
  [
    'publication leak',
    "INSERT INTO publication_state VALUES ('cms-1')",
    /unrelated_table_changed/,
  ],
  [
    'metadata corruption',
    "UPDATE wordpress_import_reports SET metadata='{}'",
    /report_metadata_mismatch/,
  ],
])
  test(`rejects ${name}`, () => {
    const f = fixture();
    assert.throws(
      () => auditArticles({ ...f, afterSql: f.afterSql + sql }),
      error,
    );
  });
test('rejects changes to pre-existing drafts', () => {
  const f = fixture();
  assert.throws(
    () =>
      auditArticles({
        ...f,
        beforeSql: f.afterSql,
        afterSql: f.afterSql + "UPDATE content_drafts SET updated_at='later'",
      }),
    /existing_row_changed/,
  );
});
test('rejects a different pinned report', () => {
  const f = fixture();
  assert.throws(
    () => auditArticles({ ...f, expectedHash: '0'.repeat(64) }),
    /report_hash_mismatch/,
  );
});
