-- Import-only provenance. No publication or legacy URL ownership is assigned.
CREATE TABLE wordpress_import_reports (
  report_sha256 TEXT PRIMARY KEY CHECK(length(report_sha256) = 64),
  metadata TEXT NOT NULL CHECK(json_valid(metadata)),
  created_at TEXT NOT NULL
);
CREATE TABLE wordpress_article_imports (
  source_id INTEGER PRIMARY KEY CHECK(source_id > 0),
  record_sha256 TEXT NOT NULL CHECK(length(record_sha256) = 64),
  row_sha256 TEXT NOT NULL CHECK(length(row_sha256) = 64),
  report_sha256 TEXT NOT NULL REFERENCES wordpress_import_reports(report_sha256),
  content_id TEXT NOT NULL UNIQUE,
  source_status TEXT NOT NULL CHECK(source_status IN ('publish', 'draft', 'private')),
  type TEXT NOT NULL CHECK(type IN ('blog', 'event', 'news', 'pressCoverage', 'video')),
  source_row TEXT NOT NULL CHECK(json_valid(source_row)),
  imported_at TEXT NOT NULL,
  CHECK(json_extract(source_row, '$.publish') = 0),
  CHECK(json_extract(source_row, '$.legacyId') = source_id),
  CHECK(json_extract(source_row, '$.type') = type),
  CHECK(json_extract(source_row, '$.source.status') = source_status)
);
CREATE TRIGGER protect_wordpress_import BEFORE INSERT ON wordpress_article_imports BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM legacy_blog_links WHERE source_id = NEW.source_id)
    OR EXISTS (SELECT 1 FROM content_drafts WHERE type = NEW.type
      AND json_extract(payload, '$.slug') = json_extract(NEW.source_row, '$.candidate.slug'))
    THEN RAISE(ABORT, 'wordpress_existing_copy') END;
END;
CREATE TRIGGER apply_wordpress_import AFTER INSERT ON wordpress_article_imports BEGIN
  INSERT INTO content_drafts (id, version, type, payload_schema_version, payload,
    created_at, updated_at, created_by, updated_by)
  VALUES (NEW.content_id, 1, NEW.type, NEW.type || '-draft/v1',
    json_extract(NEW.source_row, '$.candidate'), NEW.imported_at, NEW.imported_at,
    'wordpress-migration-v1', 'wordpress-migration-v1');
END;
CREATE TRIGGER immutable_wordpress_import BEFORE UPDATE ON wordpress_article_imports
BEGIN SELECT RAISE(ABORT, 'immutable_wordpress_import'); END;
CREATE TRIGGER retain_wordpress_import BEFORE DELETE ON wordpress_article_imports
BEGIN SELECT RAISE(ABORT, 'retain_wordpress_import'); END;
CREATE TRIGGER immutable_wordpress_report BEFORE UPDATE ON wordpress_import_reports
BEGIN SELECT RAISE(ABORT, 'immutable_wordpress_report'); END;
