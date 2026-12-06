import type { Database } from '../repositories/content-drafts';

// Internal migration boundary only. Ordinary editor/API input cannot claim a legacy URL.
export async function linkLegacyBlog(db: Database, contentId: string, sourceId: number, expectedSourceHash: string) {
  const source = await db.prepare('SELECT source_sha256 FROM legacy_blog_sources WHERE source_id = ?').bind(sourceId).first<{ source_sha256: string }>();
  if (!source || source.source_sha256 !== expectedSourceHash) throw new Error('legacy_source_mismatch');
  await db.prepare('INSERT INTO legacy_blog_links(content_id, source_id) VALUES (?, ?)').bind(contentId, sourceId).run();
}

export async function legacyBlogMetadata(db: Database, contentIds: string[]) {
  const byContentId = new Map<string, { id: number; slug: string; publishedAt: string }>();
  for (let offset = 0; offset < contentIds.length; offset += 500) {
    const rows = await db.prepare(`SELECT l.content_id, s.source_id, s.slug, s.published_at FROM legacy_blog_links l
      JOIN legacy_blog_sources s ON s.source_id = l.source_id
      WHERE l.content_id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(contentIds.slice(offset, offset + 500)))
      .all<{ content_id: string; source_id: number; slug: string; published_at: string }>();
    for (const row of rows.results) byContentId.set(row.content_id, { id: row.source_id, slug: row.slug, publishedAt: row.published_at });
  }
  return byContentId;
}
