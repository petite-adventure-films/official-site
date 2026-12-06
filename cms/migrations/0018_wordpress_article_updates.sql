-- Keep the original intake immutable; revisions record both sides of every update.
CREATE TABLE wordpress_article_updates (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  operation_key TEXT NOT NULL UNIQUE,
  source_id INTEGER NOT NULL REFERENCES wordpress_article_imports(source_id),
  content_id TEXT NOT NULL REFERENCES content_drafts(id),
  input_hash TEXT NOT NULL,
  capture TEXT NOT NULL CHECK(json_valid(capture)),
  previous_hash TEXT NOT NULL,
  next_hash TEXT NOT NULL,
  previous_row TEXT NOT NULL CHECK(json_valid(previous_row)),
  next_row TEXT NOT NULL CHECK(json_valid(next_row)),
  expected_version INTEGER NOT NULL,
  previous_payload TEXT NOT NULL CHECK(json_valid(previous_payload)),
  created_at TEXT NOT NULL,
  CHECK(json_extract(next_row, '$.legacyId') = source_id),
  CHECK(json_extract(next_row, '$.publish') = 0)
);
CREATE VIEW wordpress_current_imports AS
SELECT i.source_id, i.content_id, i.type, COALESCE(u.expected_version + 1, 1) AS baseline_version,
 COALESCE(u.next_hash, i.row_sha256) AS row_sha256,
 COALESCE(u.next_row, i.source_row) AS source_row,
 COALESCE(json_extract(u.next_row, '$.source.status'), i.source_status) AS source_status
FROM wordpress_article_imports i LEFT JOIN wordpress_article_updates u
 ON u.sequence = (SELECT MAX(x.sequence) FROM wordpress_article_updates x WHERE x.source_id = i.source_id);
CREATE TRIGGER validate_wordpress_update BEFORE INSERT ON wordpress_article_updates BEGIN
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM wordpress_current_imports i JOIN content_drafts d ON d.id = i.content_id
   WHERE i.source_id = NEW.source_id AND i.content_id = NEW.content_id
     AND i.row_sha256 = NEW.previous_hash AND i.source_row = NEW.previous_row
     AND d.version = i.baseline_version AND d.version = NEW.expected_version AND d.payload = NEW.previous_payload
     AND d.payload = json_extract(i.source_row, '$.candidate')
     AND d.type = json_extract(NEW.next_row, '$.type'))
   THEN RAISE(ABORT, 'wordpress_update_conflict') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM publication_operations WHERE state IN ('ready','delivering','unknown')
   OR (state = 'failed' AND expected_publication_version = COALESCE((SELECT version FROM publication_state WHERE content_id = publication_operations.content_id), 0)))
   THEN RAISE(ABORT, 'wordpress_publication_pending') END;
 SELECT CASE WHEN json_extract(NEW.next_row, '$.source.status') != 'publish'
   AND EXISTS (SELECT 1 FROM publication_state WHERE content_id = NEW.content_id)
   THEN RAISE(ABORT, 'wordpress_withdrawal_required') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM content_drafts WHERE id != NEW.content_id
   AND type = json_extract(NEW.next_row, '$.type')
   AND json_extract(payload, '$.slug') = json_extract(NEW.next_row, '$.candidate.slug'))
   THEN RAISE(ABORT, 'wordpress_slug_conflict') END;
END;
CREATE TRIGGER apply_wordpress_update AFTER INSERT ON wordpress_article_updates BEGIN
 UPDATE content_drafts SET payload = json_extract(NEW.next_row, '$.candidate'), version = version + 1,
 updated_at = NEW.created_at, updated_by = 'wordpress-delta-v1' WHERE id = NEW.content_id;
END;
CREATE TRIGGER immutable_wordpress_update BEFORE UPDATE ON wordpress_article_updates
BEGIN SELECT RAISE(ABORT, 'immutable_wordpress_update'); END;
CREATE TRIGGER retain_wordpress_update BEFORE DELETE ON wordpress_article_updates
BEGIN SELECT RAISE(ABORT, 'retain_wordpress_update'); END;
-- A private/draft source must never enter the ordinary publication pipeline.
CREATE TRIGGER protect_wordpress_private_publication BEFORE INSERT ON publication_operations
WHEN EXISTS (SELECT 1 FROM wordpress_current_imports WHERE content_id = NEW.content_id AND source_status != 'publish')
BEGIN SELECT RAISE(ABORT, 'wordpress_source_not_public'); END;
