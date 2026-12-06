import { currentWordpressReads } from '../services/wordpress-current';
import { wordpressLinkPath } from '../../../packages/content-schema/wordpress-link';
import { HttpError } from '../auth';
import type { Database } from '../repositories/content-drafts';

export async function wordpressLink(request: Request, db: Database) {
  db = await currentWordpressReads(db);
  if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed');
  const values = new URL(request.url).searchParams.getAll('url');
  const original = values[0];
  const path = original && wordpressLinkPath(original);
  if (values.length !== 1 || !path) throw new HttpError(400, 'invalid_link');
  const table = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='wordpress_article_imports'").first();
  const targets = new Set<string>();
  if (table) {
    const rows = await db.prepare(`SELECT i.content_id,
      json_extract(i.source_row, '$.source.originalUrl') AS original_url,
      json_extract(i.source_row, '$.source.path') AS source_path
      FROM wordpress_article_imports i JOIN content_drafts d ON d.id = i.content_id AND d.type = i.type
      WHERE i.type = 'blog' AND i.source_status IN ('draft', 'private')`).all<{
        content_id: string; original_url: string | null; source_path: string | null;
      }>();
    for (const row of rows.results) {
      const originals = [row.original_url, row.source_path?.startsWith('/') && !row.source_path.startsWith('//')
        ? `https://petiteadventurefilms.com${row.source_path}` : null];
      if (originals.some(value => value && wordpressLinkPath(value) === path)) {
        if (!/^[a-f0-9-]{36}$/i.test(row.content_id)) throw new HttpError(409, 'invalid_link_target');
        targets.add(`/cms/blog/${row.content_id}/edit`);
      }
    }
  }
  if (targets.size > 1) throw new HttpError(409, 'ambiguous_link');
  // An unknown/public link keeps its original destination; never invent an article.
  return new Response(null, { status: 302, headers: {
    Location: [...targets][0] ?? original, 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  } });
}
