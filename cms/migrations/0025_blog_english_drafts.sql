-- One immutable operation per edit. Settings never overwrite the latest translation.
CREATE TABLE blog_english_operations (
  content_id TEXT NOT NULL REFERENCES content_drafts(id),
  version INTEGER NOT NULL CHECK (version > 0),
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  action TEXT NOT NULL CHECK (action IN ('configure','save','restore')),
  payload TEXT CHECK (payload IS NULL OR json_valid(payload)),
  source_revision TEXT,
  source_snapshot TEXT CHECK (source_snapshot IS NULL OR json_valid(source_snapshot)),
  restored_from INTEGER,
  PRIMARY KEY(content_id,version),
  UNIQUE(actor_id,operation_id),
  FOREIGN KEY(content_id,restored_from) REFERENCES blog_english_operations(content_id,version),
  CHECK ((action='configure') = (payload IS NULL)),
  CHECK ((action='restore') = (restored_from IS NOT NULL)),
  CHECK (action='configure' OR enabled=1)
);
