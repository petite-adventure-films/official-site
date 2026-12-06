CREATE TABLE wordpress_media_updates (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT,
 operation_key TEXT NOT NULL UNIQUE,
 source_url TEXT NOT NULL REFERENCES wordpress_media_sources(source_url),
 previous_sha256 TEXT NOT NULL,
 sha256 TEXT NOT NULL REFERENCES wordpress_media_objects(sha256),
 evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
 captured_at TEXT NOT NULL
);
CREATE VIEW wordpress_current_media_sources AS
 SELECT s.source_url,COALESCE(u.sha256,s.sha256) AS sha256,
 CASE WHEN u.sequence IS NULL THEN s.disposition ELSE 'verified-local' END AS disposition,
 COALESCE(u.evidence_json,s.evidence_json) AS evidence_json
 FROM wordpress_media_sources s LEFT JOIN wordpress_media_updates u
 ON u.sequence=(SELECT MAX(x.sequence) FROM wordpress_media_updates x WHERE x.source_url=s.source_url);
CREATE TRIGGER validate_wordpress_media_update BEFORE INSERT ON wordpress_media_updates BEGIN
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM wordpress_current_media_sources WHERE source_url=NEW.source_url AND sha256=NEW.previous_sha256)
 OR NOT EXISTS (SELECT 1 FROM wordpress_media_objects m JOIN media_uploads u ON u.id=m.asset_id
 WHERE m.sha256=NEW.sha256 AND m.state='confirmed' AND json_extract(u.asset_json,'$.original.sha256')=NEW.sha256)
 THEN RAISE(ABORT,'media_revision_conflict') END;
END;
CREATE TRIGGER immutable_wordpress_media_update BEFORE UPDATE ON wordpress_media_updates
BEGIN SELECT RAISE(ABORT,'immutable_wordpress_media_update'); END;
CREATE TRIGGER retain_wordpress_media_update BEFORE DELETE ON wordpress_media_updates
BEGIN SELECT RAISE(ABORT,'retain_wordpress_media_update'); END;
