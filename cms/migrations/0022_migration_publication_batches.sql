CREATE TABLE migration_publication_batches (
 operation_id TEXT PRIMARY KEY REFERENCES publication_operations(id),
 total_count INTEGER NOT NULL CHECK(total_count > 0),
 new_count INTEGER NOT NULL CHECK(new_count > 0 AND new_count <= total_count)
);

CREATE TABLE migration_publication_members (
 operation_id TEXT NOT NULL REFERENCES migration_publication_batches(operation_id),
 content_id TEXT NOT NULL REFERENCES content_drafts(id),
 draft_version INTEGER NOT NULL,
 revision_id TEXT NOT NULL UNIQUE,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 content_hash TEXT NOT NULL,
 slug TEXT NOT NULL,
 PRIMARY KEY(operation_id, content_id),
 UNIQUE(operation_id, slug)
);

CREATE TRIGGER validate_migration_publication_member BEFORE INSERT ON migration_publication_members BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM publication_operations p
   JOIN content_drafts d ON d.id = NEW.content_id AND d.version = NEW.draft_version
   JOIN wordpress_current_imports i ON i.content_id = d.id AND i.source_status = 'publish'
   JOIN wordpress_route_links l ON l.source_id = i.source_id AND l.content_id = d.id
   WHERE p.id = NEW.operation_id AND p.state = 'delivering' AND p.content_id <> d.id
     AND p.target_slug <> NEW.slug AND d.version = i.baseline_version
     AND NOT EXISTS (SELECT 1 FROM publication_state s WHERE s.content_id = d.id)
     AND NOT EXISTS (SELECT 1 FROM publication_withdrawals w WHERE w.content_id = d.id)
     AND NOT EXISTS (SELECT 1 FROM event_url_owners u WHERE u.slug = NEW.slug AND u.content_id IS NOT d.id)
     AND NOT EXISTS (SELECT 1 FROM hosted_staging_jobs j WHERE j.operation_id = p.id)
 ) THEN RAISE(ABORT, 'invalid_migration_publication_member') END;
END;

-- The only way to seal a batch is to queue its fixed R2 manifest. Recheck the
-- entire baseline here because editorial saves can race candidate preparation.
CREATE TRIGGER seal_migration_publication_batch BEFORE INSERT ON hosted_staging_jobs
WHEN EXISTS (SELECT 1 FROM migration_publication_batches WHERE operation_id = NEW.operation_id) BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM migration_publication_batches b
   JOIN publication_operations p ON p.id = b.operation_id
   JOIN content_drafts d ON d.id = p.content_id AND d.version = p.draft_version
   JOIN wordpress_current_imports i ON i.content_id = d.id AND i.source_status = 'publish' AND i.baseline_version = d.version
   JOIN wordpress_route_links l ON l.source_id = i.source_id AND l.content_id = d.id
   WHERE b.operation_id = NEW.operation_id AND p.state = 'delivering'
     AND NEW.state = 'queued' AND NEW.attempt = p.attempt AND NEW.content_hash = p.content_hash
     AND NOT EXISTS (SELECT 1 FROM publication_state s WHERE s.content_id = d.id)
     AND NOT EXISTS (SELECT 1 FROM publication_withdrawals w WHERE w.content_id = d.id)
     AND b.total_count = (SELECT COUNT(*) FROM wordpress_current_imports WHERE source_status = 'publish')
     AND b.total_count - b.new_count = (SELECT COUNT(*) FROM active_publications)
     AND NOT EXISTS (
       SELECT 1 FROM active_publications s WHERE NOT EXISTS (
         SELECT 1 FROM wordpress_current_imports imported
         WHERE imported.content_id = s.content_id AND imported.source_status = 'publish'
       )
     )
     AND b.new_count - 1 = (SELECT COUNT(*) FROM migration_publication_members m WHERE m.operation_id = b.operation_id)
     AND NOT EXISTS (
       SELECT 1 FROM migration_publication_members m JOIN content_drafts member ON member.id = m.content_id
       WHERE m.operation_id = b.operation_id AND member.version <> m.draft_version
     )
 ) THEN RAISE(ABORT, 'migration_publication_baseline_changed') END;
END;

CREATE TRIGGER prevent_individual_migration_batch_retry BEFORE UPDATE OF state ON publication_operations
WHEN NEW.state = 'ready' AND EXISTS (SELECT 1 FROM migration_publication_batches WHERE operation_id = NEW.id)
BEGIN SELECT RAISE(IGNORE); END;

CREATE TRIGGER finalize_migration_publication_batch AFTER UPDATE OF state ON publication_operations
WHEN NEW.state = 'succeeded' AND OLD.state IN ('delivering', 'unknown')
 AND EXISTS (SELECT 1 FROM migration_publication_batches WHERE operation_id = NEW.id) BEGIN
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM hosted_staging_jobs j WHERE j.operation_id = NEW.id AND j.attempt = NEW.attempt
     AND j.state = 'succeeded' AND j.content_hash = NEW.content_hash
     AND j.deployment_id || ':' || j.release_hash = NEW.receipt
 ) THEN RAISE(ABORT, 'missing_migration_publication_confirmation') END;
 INSERT INTO publication_revisions (id, content_id, version, payload, content_hash, published_at, published_by, published_name)
   SELECT revision_id, content_id, 1, payload, content_hash, NEW.completed_at, NEW.actor_id, NEW.actor_name
   FROM migration_publication_members WHERE operation_id = NEW.id;
 INSERT INTO publication_state (content_id, version, revision_id, content_hash)
   SELECT content_id, 1, revision_id, content_hash FROM migration_publication_members WHERE operation_id = NEW.id;
 INSERT INTO event_url_owners (slug, content_id, origin)
   SELECT slug, content_id, 'cms' FROM migration_publication_members WHERE operation_id = NEW.id
   ON CONFLICT(slug) DO NOTHING;
 SELECT CASE WHEN EXISTS (
   SELECT 1 FROM migration_publication_members m JOIN event_url_owners u ON m.slug = u.slug
   WHERE m.operation_id = NEW.id AND u.content_id IS NOT m.content_id
 ) THEN RAISE(ABORT, 'migration_publication_url_reserved') END;
 INSERT INTO event_canonical_urls (content_id, slug)
   SELECT content_id, slug FROM migration_publication_members WHERE operation_id = NEW.id;
 DELETE FROM migration_publication_members WHERE operation_id = NEW.id;
END;

CREATE TRIGGER discard_failed_migration_publication_members AFTER UPDATE OF state ON publication_operations
WHEN NEW.state = 'failed' AND EXISTS (SELECT 1 FROM migration_publication_batches WHERE operation_id = NEW.id)
BEGIN DELETE FROM migration_publication_members WHERE operation_id = NEW.id; END;
