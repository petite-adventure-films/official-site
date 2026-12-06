ALTER TABLE wordpress_article_updates ADD COLUMN route_plan TEXT CHECK(route_plan IS NULL OR json_valid(route_plan));
CREATE TABLE wordpress_route_aliases (
 old_slug TEXT PRIMARY KEY,
 source_id INTEGER NOT NULL REFERENCES wordpress_article_imports(source_id),
 content_id TEXT NOT NULL REFERENCES content_drafts(id),
 update_sequence INTEGER NOT NULL REFERENCES wordpress_article_updates(sequence)
);
DROP TRIGGER validate_wordpress_route_link;
CREATE TRIGGER validate_wordpress_route_link BEFORE INSERT ON wordpress_route_links BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM wordpress_current_imports i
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
CREATE TRIGGER apply_wordpress_updated_route AFTER INSERT ON wordpress_article_updates
WHEN json_extract(NEW.next_row,'$.source.status')='publish' BEGIN
 SELECT CASE WHEN NEW.route_plan IS NULL THEN RAISE(ABORT,'missing_updated_route') END;
 INSERT INTO wordpress_route_links(source_id,content_id,old_slug,anchor)
 SELECT NEW.source_id,NEW.content_id,json_extract(NEW.route_plan,'$.oldSlug'),json_extract(NEW.route_plan,'$.anchor')
 WHERE NOT EXISTS (SELECT 1 FROM wordpress_route_links WHERE source_id=NEW.source_id);
 SELECT CASE WHEN EXISTS (SELECT 1 FROM event_url_owners WHERE slug=json_extract(NEW.route_plan,'$.oldSlug') AND content_id IS NOT NEW.content_id)
 THEN RAISE(ABORT,'updated_route_conflict') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM wordpress_route_aliases WHERE old_slug=json_extract(NEW.route_plan,'$.oldSlug') AND content_id!=NEW.content_id)
 THEN RAISE(ABORT,'updated_route_conflict') END;
 INSERT INTO wordpress_route_aliases(old_slug,source_id,content_id,update_sequence)
 SELECT json_extract(NEW.route_plan,'$.oldSlug'),NEW.source_id,NEW.content_id,NEW.sequence
 WHERE json_extract(NEW.route_plan,'$.oldSlug') IS NOT NULL
 ON CONFLICT(old_slug) DO NOTHING;
 INSERT INTO event_url_owners(slug,content_id,origin)
 SELECT json_extract(NEW.route_plan,'$.oldSlug'),NEW.content_id,'cms'
 WHERE json_extract(NEW.route_plan,'$.oldSlug') IS NOT NULL
 ON CONFLICT(slug) DO NOTHING;
END;
CREATE TRIGGER immutable_wordpress_alias BEFORE UPDATE ON wordpress_route_aliases
BEGIN SELECT RAISE(ABORT,'immutable_wordpress_alias'); END;
CREATE TRIGGER retain_wordpress_alias BEFORE DELETE ON wordpress_route_aliases
BEGIN SELECT RAISE(ABORT,'retain_wordpress_alias'); END;
