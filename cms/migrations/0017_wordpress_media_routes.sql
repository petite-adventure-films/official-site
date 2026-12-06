-- Derived lookup only; originals and asset identity remain in the existing ledgers.
CREATE TABLE wordpress_media_routes (
  path TEXT PRIMARY KEY CHECK(path LIKE '/wp/wp-content/uploads/%'),
  source_url TEXT NOT NULL REFERENCES wordpress_media_sources(source_url)
);
CREATE TRIGGER wordpress_media_route_verified
BEFORE INSERT ON wordpress_media_routes
WHEN NOT EXISTS (
  SELECT 1 FROM wordpress_media_sources s
  JOIN wordpress_media_objects m ON m.sha256=s.sha256
  JOIN media_uploads u ON u.id=m.asset_id
  WHERE s.source_url=NEW.source_url AND m.state='confirmed'
    AND s.disposition IN ('verified-local','recovery-verified-local')
)
BEGIN SELECT RAISE(ABORT, 'unverified_media_route'); END;
CREATE TRIGGER wordpress_media_route_conflict
BEFORE INSERT ON wordpress_media_routes
WHEN EXISTS (SELECT 1 FROM wordpress_media_routes WHERE path=NEW.path AND source_url<>NEW.source_url)
BEGIN SELECT RAISE(ABORT, 'conflicting_media_route'); END;
CREATE TRIGGER wordpress_media_route_immutable
BEFORE UPDATE ON wordpress_media_routes
BEGIN SELECT RAISE(ABORT, 'immutable_media_route'); END;
