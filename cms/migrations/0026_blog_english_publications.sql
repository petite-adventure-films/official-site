-- The English public pointer always refers to one immutable, saved English revision.
CREATE TABLE blog_english_releases (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL REFERENCES content_drafts(id),
  actor_id TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('publish','withdraw')),
  version INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  source_id TEXT NOT NULL,
  previous_id TEXT,
  hash TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','succeeded','failed')),
  receipt TEXT,
  UNIQUE(actor_id,operation_id),
  FOREIGN KEY(content_id,revision) REFERENCES blog_english_operations(content_id,version)
);
CREATE UNIQUE INDEX english_single_active ON blog_english_releases((1)) WHERE state='pending';
CREATE TABLE blog_english_live (
  content_id TEXT PRIMARY KEY REFERENCES content_drafts(id),
  release_id TEXT NOT NULL REFERENCES blog_english_releases(id)
);
CREATE TRIGGER english_guard BEFORE INSERT ON blog_english_releases BEGIN
  SELECT CASE WHEN EXISTS(SELECT 1 FROM publication_operations WHERE state IN ('ready','delivering','unknown'))
    OR NEW.source_id IS NOT (SELECT revision_id FROM active_publications WHERE content_id=NEW.content_id)
    OR NEW.previous_id IS NOT (SELECT release_id FROM blog_english_live WHERE content_id=NEW.content_id)
    OR NEW.version IS NOT (SELECT MAX(version) FROM blog_english_operations WHERE content_id=NEW.content_id)
    OR NOT EXISTS(SELECT 1 FROM blog_english_operations WHERE content_id=NEW.content_id AND version=NEW.version AND enabled=1)
    THEN RAISE(ABORT,'english_release_conflict') END;
END;
CREATE TRIGGER japanese_guard BEFORE INSERT ON publication_operations
WHEN NEW.state IN ('ready','delivering','unknown') AND EXISTS(SELECT 1 FROM blog_english_releases WHERE state='pending')
BEGIN SELECT RAISE(ABORT,'publication_single_active'); END;
CREATE TRIGGER japanese_retry_guard BEFORE UPDATE OF state ON publication_operations
WHEN NEW.state IN ('ready','delivering','unknown') AND EXISTS(SELECT 1 FROM blog_english_releases WHERE state='pending')
BEGIN SELECT RAISE(ABORT,'publication_single_active'); END;
CREATE TRIGGER english_disable_guard BEFORE INSERT ON blog_english_operations
WHEN NEW.enabled=0 AND (EXISTS(SELECT 1 FROM blog_english_live WHERE content_id=NEW.content_id)
  OR EXISTS(SELECT 1 FROM blog_english_releases WHERE content_id=NEW.content_id AND state='pending'))
BEGIN SELECT RAISE(ABORT,'english_withdraw_required'); END;
CREATE TRIGGER finalize_english AFTER UPDATE OF state ON blog_english_releases
WHEN OLD.state='pending' AND NEW.state='succeeded' BEGIN
  SELECT CASE WHEN NEW.receipt IS NULL THEN RAISE(ABORT,'missing_confirmation') END;
  DELETE FROM blog_english_live WHERE content_id=NEW.content_id;
  INSERT INTO blog_english_live(content_id,release_id) SELECT NEW.content_id,NEW.id WHERE NEW.action='publish';
END;
CREATE TRIGGER withdraw_english_with_japanese AFTER UPDATE OF state ON publication_operations
WHEN NEW.action='withdraw' AND NEW.state='succeeded' BEGIN
  DELETE FROM blog_english_live WHERE content_id=NEW.content_id;
END;
