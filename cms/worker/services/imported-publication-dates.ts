import { activePublicationReads } from './active-publications';
import { currentWordpressReads } from './wordpress-current';
import type { Database } from '../repositories/content-drafts';

// Provenance is import-only, never an editor-supplied publication date.
// Only the current publication set and its candidate need to cross this boundary.
export async function importedPublicationDates(db: Database, candidateId?: string, onlyCandidate = false): Promise<Map<string, string>> {
  db = await activePublicationReads(db);
  db = await currentWordpressReads(db);
  const dates = new Map<string, string>();
  const table = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'wordpress_article_imports'").first();
  if (!table) return dates; // Existing installations without the migration ledger.
  const rows = await db.prepare(`SELECT i.content_id, i.type, d.type AS draft_type,
      json_extract(i.source_row, '$.source.published') AS published
    FROM wordpress_article_imports i JOIN content_drafts d ON d.id = i.content_id
    WHERE i.source_status = 'publish' AND ${onlyCandidate ? 'i.content_id = ?' : `(i.content_id = ? OR EXISTS
      (SELECT 1 FROM publication_state s WHERE s.content_id = i.content_id))`}`)
    .bind(candidateId ?? null).all<{ content_id: string; type: string; draft_type: string; published: unknown }>();
  for (const row of rows.results) {
    if (row.type !== row.draft_type || typeof row.published !== 'string' || !/^\d{4}\/\d{2}\/\d{2}$/.test(row.published))
      throw new Error('invalid_imported_publication_date');
    const day = row.published.replaceAll('/', '-');
    // The source has day precision. Midnight UTC is a canonical snapshot encoding,
    // not a claim about the original publication's time of day.
    const iso = `${day}T00:00:00.000Z`;
    const parsed = new Date(iso);
    if (day.startsWith('0000') || !Number.isFinite(parsed.valueOf()) || parsed.toISOString() !== iso)
      throw new Error('invalid_imported_publication_date');
    dates.set(row.content_id, iso);
  }
  return dates;
}
