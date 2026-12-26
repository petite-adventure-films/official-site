-- Access-only migration overlay. Existing Japanese drafts and publication records remain intact.
CREATE TABLE blog_editions (
 id TEXT PRIMARY KEY, version INTEGER NOT NULL, actor TEXT NOT NULL,
 operation TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL,
 draft TEXT NOT NULL CHECK(json_valid(draft)), live TEXT NOT NULL CHECK(json_valid(live)),
 slug TEXT UNIQUE
);
CREATE TABLE blog_edition_paths (slug TEXT PRIMARY KEY, article TEXT NOT NULL);
CREATE TRIGGER edition_path_insert AFTER INSERT ON blog_editions WHEN NEW.slug IS NOT NULL BEGIN
 INSERT INTO blog_edition_paths VALUES(NEW.slug,NEW.id)
 ON CONFLICT(slug) DO UPDATE SET article=CASE WHEN article=NEW.id THEN article ELSE NULL END;
END;
CREATE TRIGGER edition_path_update AFTER UPDATE OF slug ON blog_editions WHEN NEW.slug IS NOT NULL BEGIN
 INSERT INTO blog_edition_paths VALUES(NEW.slug,NEW.id)
 ON CONFLICT(slug) DO UPDATE SET article=CASE WHEN article=NEW.id THEN article ELSE NULL END;
END;
CREATE TABLE blog_translation_requests (
 source TEXT PRIMARY KEY, started INTEGER NOT NULL, result TEXT
);
