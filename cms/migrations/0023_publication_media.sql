ALTER TABLE hosted_staging_jobs ADD COLUMN publication_media_json TEXT;

-- Retain the immutable media identity independently of the current HTML version.
CREATE TABLE publication_media (
  asset_id TEXT PRIMARY KEY REFERENCES media_uploads(id),
  sha256 TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  FOREIGN KEY (operation_id, attempt) REFERENCES hosted_staging_jobs(operation_id, attempt)
);
