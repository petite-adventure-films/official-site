-- Existing grants cover the stored image only. Never infer a grant from a generated file.
ALTER TABLE publication_media ADD COLUMN display_sha256 TEXT
  CHECK (display_sha256 IS NULL OR (length(display_sha256) = 64 AND display_sha256 NOT GLOB '*[^0-9a-f]*'));
