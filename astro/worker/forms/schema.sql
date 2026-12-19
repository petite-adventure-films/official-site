CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK(state IN ('pending','sent')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
