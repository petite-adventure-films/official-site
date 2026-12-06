import type { Database } from '../repositories/content-drafts';
export async function activePublicationReads(db: Database): Promise<Database> {
  const enabled = await db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='view' AND name='active_publications'",
    )
    .first();
  return enabled
    ? {
        prepare: (sql) =>
          db.prepare(
            sql.replaceAll(
              /(FROM|JOIN) publication_state\b/g,
              '$1 active_publications',
            ),
          ),
      }
    : db;
}
