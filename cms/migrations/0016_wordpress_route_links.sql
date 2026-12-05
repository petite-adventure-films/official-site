-- Explicit migration-only registration, separate from article intake/publication.
CREATE TABLE wordpress_route_links (
  source_id INTEGER PRIMARY KEY REFERENCES wordpress_article_imports(source_id),
  content_id TEXT NOT NULL UNIQUE REFERENCES content_drafts(id),
  old_slug TEXT UNIQUE,
  anchor TEXT UNIQUE,
  CHECK ((old_slug IS NOT NULL AND anchor IS NULL) OR (old_slug IS NULL AND anchor IS NOT NULL))
);
CREATE TRIGGER validate_wordpress_route_link BEFORE INSERT ON wordpress_route_links BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM wordpress_article_imports i
    JOIN content_drafts d ON d.id = i.content_id AND d.type = i.type
    WHERE i.source_id = NEW.source_id AND i.content_id = NEW.content_id AND i.source_status = 'publish'
      AND ((i.type = 'news' AND NEW.old_slug IS NULL AND NEW.anchor = 'news-' || i.source_id
          AND json_extract(i.source_row, '$.source.anchor') = NEW.anchor
          AND json_type(i.source_row, '$.source.path') = 'null')
        OR (NEW.anchor IS NULL AND NEW.old_slug = CASE i.type
          WHEN 'blog' THEN 'local-blog/' || json_extract(i.source_row, '$.candidate.slug')
          WHEN 'event' THEN CAST(i.source_id AS TEXT)
          WHEN 'pressCoverage' THEN 'cms-media/' || i.source_id
          WHEN 'video' THEN 'cms-channel/' || i.source_id END
          AND (i.type = 'blog' OR json_extract(i.source_row, '$.source.path') = CASE i.type
            WHEN 'event' THEN '/events/' || i.source_id || '/'
            WHEN 'pressCoverage' THEN '/media/' || i.source_id || '/'
            WHEN 'video' THEN '/channel/' || i.source_id || '/' END))))
    OR EXISTS (SELECT 1 FROM legacy_blog_links WHERE source_id = NEW.source_id)
    OR EXISTS (SELECT 1 FROM event_url_owners WHERE slug = NEW.old_slug
      AND NOT (origin = 'legacy' AND content_id IS NULL) AND content_id IS NOT NEW.content_id)
    OR EXISTS (SELECT 1 FROM publication_operations WHERE state IN ('ready','delivering','unknown') OR (state = 'failed' AND expected_publication_version = COALESCE((SELECT version FROM publication_state WHERE content_id = publication_operations.content_id), 0)))
    THEN RAISE(ABORT, 'wordpress_route_conflict') END;
END;
CREATE TRIGGER claim_wordpress_route AFTER INSERT ON wordpress_route_links
WHEN NEW.old_slug IS NOT NULL BEGIN
  INSERT INTO event_url_owners(slug, content_id, origin) VALUES (NEW.old_slug, NEW.content_id, 'cms')
    ON CONFLICT(slug) DO UPDATE SET content_id = excluded.content_id, origin = 'cms';
END;
CREATE TRIGGER immutable_wordpress_route BEFORE UPDATE ON wordpress_route_links
BEGIN SELECT RAISE(ABORT, 'immutable_wordpress_route'); END;
CREATE TRIGGER retain_wordpress_route BEFORE DELETE ON wordpress_route_links
BEGIN SELECT RAISE(ABORT, 'retain_wordpress_route'); END;
