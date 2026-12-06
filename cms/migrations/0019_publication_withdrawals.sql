ALTER TABLE publication_operations ADD COLUMN action TEXT NOT NULL DEFAULT 'publish' CHECK(action IN ('publish','withdraw'));
CREATE TABLE publication_withdrawals (
 content_id TEXT PRIMARY KEY REFERENCES content_drafts(id),
 operation_id TEXT NOT NULL REFERENCES publication_operations(id),
 source_id INTEGER,
 paths TEXT NOT NULL CHECK(json_valid(paths)),
 confirmed_at TEXT NOT NULL
);
CREATE VIEW active_publications AS SELECT s.* FROM publication_state s
 WHERE NOT EXISTS (SELECT 1 FROM publication_withdrawals w WHERE w.content_id=s.content_id);
CREATE TRIGGER immutable_publication_action BEFORE UPDATE OF action ON publication_operations
BEGIN SELECT RAISE(ABORT, 'immutable_publication_action'); END;
DROP TRIGGER finalize_publication;
CREATE TRIGGER finalize_publication AFTER UPDATE OF state ON publication_operations
WHEN NEW.action = 'publish' AND NEW.state = 'succeeded' AND OLD.state IN ('delivering', 'unknown') BEGIN
  SELECT CASE WHEN NEW.receipt IS NULL OR NEW.revision_id IS NULL OR NEW.completed_at IS NULL
    THEN RAISE(ABORT, 'missing_confirmation') END;
  SELECT CASE WHEN COALESCE((SELECT version FROM publication_state WHERE content_id = NEW.content_id), 0) != NEW.expected_publication_version
    THEN RAISE(ABORT, 'publication_version_conflict') END;
  INSERT INTO publication_revisions (id, content_id, version, payload, content_hash, published_at, published_by, published_name)
    VALUES (NEW.revision_id, NEW.content_id, NEW.expected_publication_version + 1, OLD.payload, NEW.content_hash, NEW.completed_at, NEW.actor_id, NEW.actor_name);
  INSERT INTO publication_state (content_id, version, revision_id, content_hash)
    VALUES (NEW.content_id, NEW.expected_publication_version + 1, NEW.revision_id, NEW.content_hash)
    ON CONFLICT(content_id) DO UPDATE SET version = excluded.version, revision_id = excluded.revision_id, content_hash = excluded.content_hash;
  DELETE FROM publication_revisions WHERE content_id = NEW.content_id AND id NOT IN
    (SELECT id FROM publication_revisions WHERE content_id = NEW.content_id ORDER BY version DESC LIMIT 3);
END;
CREATE TRIGGER finalize_withdrawal AFTER UPDATE OF state ON publication_operations
WHEN NEW.action='withdraw' AND NEW.state='succeeded' AND OLD.state IN ('delivering','unknown') BEGIN
 SELECT CASE WHEN NEW.receipt IS NULL OR NEW.completed_at IS NULL OR COALESCE((SELECT version FROM publication_state WHERE content_id=NEW.content_id),0)!=NEW.expected_publication_version
 THEN RAISE(ABORT,'withdrawal_confirmation_required') END;
 INSERT INTO publication_withdrawals(content_id,operation_id,source_id,paths,confirmed_at)
 VALUES (NEW.content_id,NEW.id,json_extract(NEW.routes,'$.withdrawal.sourceId'),json_extract(NEW.routes,'$.withdrawal.paths'),NEW.completed_at)
 ON CONFLICT(content_id) DO UPDATE SET operation_id=excluded.operation_id,source_id=excluded.source_id,paths=excluded.paths,confirmed_at=excluded.confirmed_at;
END;
CREATE TRIGGER finalize_republication AFTER UPDATE OF state ON publication_operations
WHEN NEW.action='publish' AND NEW.state='succeeded' AND OLD.state IN ('delivering','unknown') BEGIN
 DELETE FROM publication_withdrawals WHERE content_id=NEW.content_id;
END;

DROP TRIGGER finalize_publication_url;
CREATE TRIGGER finalize_publication_url AFTER UPDATE OF state ON publication_operations
WHEN NEW.action = 'publish' AND NEW.state = 'succeeded' AND OLD.state IN ('delivering', 'unknown') BEGIN
  SELECT CASE WHEN NEW.routes IS NULL OR NEW.target_slug IS NULL
    THEN RAISE(ABORT, 'missing_publication_routes') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM event_url_owners WHERE slug = NEW.target_slug AND content_id IS NOT NEW.content_id)
    THEN RAISE(ABORT, 'url_reserved') END;
  INSERT INTO event_url_owners(slug, content_id, origin) VALUES (NEW.target_slug, NEW.content_id, 'cms')
    ON CONFLICT(slug) DO NOTHING;
  INSERT INTO event_canonical_urls(content_id, slug) VALUES (NEW.content_id, NEW.target_slug)
    ON CONFLICT(content_id) DO UPDATE SET slug = excluded.slug;
END;

DROP TRIGGER validate_wordpress_update;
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
   AND (EXISTS (SELECT 1 FROM active_publications WHERE content_id = NEW.content_id)
     OR (EXISTS (SELECT 1 FROM wordpress_current_imports WHERE content_id=NEW.content_id AND source_status='publish')
       AND NOT EXISTS (SELECT 1 FROM publication_withdrawals WHERE content_id=NEW.content_id)))
   THEN RAISE(ABORT, 'wordpress_withdrawal_required') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM content_drafts WHERE id != NEW.content_id
   AND type = json_extract(NEW.next_row, '$.type')
   AND json_extract(payload, '$.slug') = json_extract(NEW.next_row, '$.candidate.slug'))
   THEN RAISE(ABORT, 'wordpress_slug_conflict') END;
END;
