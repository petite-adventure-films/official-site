import type { EnglishText } from '../../src/features/english/model';
import type { Database } from '../repositories/content-drafts';

export type EnglishCandidate = { id: string; text: EnglishText | null; publishedAt: string };

// Japanese releases keep the last confirmed translation, not the latest English draft.
export async function englishSnapshot(db: Database, candidate?: EnglishCandidate) {
  const entries = new Map<string, EnglishText>();
  if (await db.prepare("SELECT 1 FROM sqlite_master WHERE name='blog_english_live'").first()) {
    const { results } = await db
      .prepare(
        `SELECT l.content_id,o.payload FROM blog_english_live l
      JOIN active_publications p ON p.content_id=l.content_id
      JOIN blog_english_releases r ON r.id=l.release_id
      JOIN blog_english_operations o ON o.content_id=l.content_id AND o.version=r.revision`,
      )
      .all<{ content_id: string; payload: string }>();
    for (const row of results) entries.set(row.content_id, JSON.parse(row.payload));
  }
  if (candidate) {
    if (candidate.text) entries.set(candidate.id, candidate.text);
    else entries.delete(candidate.id);
  }
  return { entries, publishedAt: candidate?.publishedAt };
}
