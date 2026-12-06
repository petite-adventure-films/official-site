import type { Database } from '../repositories/content-drafts';
// Read current provenance when available, retain compatibility before migration 0018.
export async function currentWordpressReads(db: Database): Promise<Database> {
  const view = await db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='view' AND name='wordpress_current_imports'",
    )
    .first();
  if (!view) return db;
  return {
    prepare: (sql) =>
      db.prepare(
        sql.replaceAll(
          /(FROM|JOIN) wordpress_article_imports\b/g,
          '$1 wordpress_current_imports',
        ),
      ),
  };
}
