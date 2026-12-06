import { blogPath, localBlogSlugPrefix } from '../blog-publication';
import type { Database } from '../repositories/content-drafts';
import { slugIssue } from '../../src/features/content/slug';
export class PublicationUrlConflict extends Error {}
export type EventRoutes = { canonicalPath: string; redirects: { from: string; to: string }[] };
export function eventPath(slug: string) {
  if (slugIssue(slug)) throw new PublicationUrlConflict('invalid_slug');
  return `/events/${encodeURIComponent(slug)}/`;
}
export function publicationPath(slug: string) {
  if (slug.startsWith(localBlogSlugPrefix)) return blogPath(slug.slice(localBlogSlugPrefix.length));
  for (const [prefix, section] of [['cms-media/', 'media'], ['cms-channel/', 'channel'], ['cms-news/', 'news']] as const) {
    if (slug.startsWith(prefix)) {
      const value = slug.slice(prefix.length);
      if (slugIssue(value)) throw new PublicationUrlConflict('invalid_slug');
      return section === 'news' ? `/news/#cms-${encodeURIComponent(value)}` : `/${section}/${encodeURIComponent(value)}/`;
    }
  }
  return eventPath(slug);
}

function redirectsTo(previousSlug: string, canonicalPath: string): EventRoutes['redirects'] {
  const from = publicationPath(previousSlug);
  // An old URL has no HTML, so Static Assets needs both slash spellings.
  return (from.endsWith('/') ? [from, from.slice(0, -1)] : [from])
    .map(source => ({ from: source, to: canonicalPath }));
}

export class PublicationUrls {
  constructor(private db: Database) {}
  async plan(contentId: string, slug: string): Promise<EventRoutes> {
    const canonicalPath = publicationPath(slug);
    const owner = await this.db.prepare('SELECT content_id FROM event_url_owners WHERE slug = ?').bind(slug).first<{ content_id: string | null }>();
    if (owner && owner.content_id !== contentId) throw new PublicationUrlConflict('url_reserved');
    const previous = await this.db.prepare('SELECT slug FROM event_url_owners WHERE content_id = ? ORDER BY slug').bind(contentId).all<{ slug: string }>();
    return { canonicalPath, redirects: previous.results.filter(row => row.slug !== slug)
      .flatMap(row => redirectsTo(row.slug, canonicalPath)) };
  }

  async planMany(entries: { contentId: string; slug: string }[]): Promise<Map<string, EventRoutes>> {
    const plans = new Map<string, EventRoutes>();
    for (const { contentId, slug } of entries) plans.set(contentId, { canonicalPath: publicationPath(slug), redirects: [] });
    // D1 counts each statement, including statements sent using batch().
    for (let offset = 0; offset < entries.length; offset += 500) {
      const rows = await this.db.prepare(`WITH requested AS (
        SELECT json_extract(value, '$.contentId') AS id, json_extract(value, '$.slug') AS slug
        FROM json_each(?)
      ) SELECT requested.id, owner.slug IS NOT NULL AS reserved, owner.content_id AS owner_id, previous.slug AS previous_slug
        FROM requested
        LEFT JOIN event_url_owners owner ON owner.slug = requested.slug
        LEFT JOIN event_url_owners previous ON previous.content_id = requested.id AND previous.slug <> requested.slug
        ORDER BY previous.slug`)
        .bind(JSON.stringify(entries.slice(offset, offset + 500)))
        .all<{ id: string; reserved: number; owner_id: string | null; previous_slug: string | null }>();
      for (const row of rows.results) {
        if (row.reserved && row.owner_id !== row.id) throw new PublicationUrlConflict('url_reserved');
        if (row.previous_slug !== null) {
          const plan = plans.get(row.id)!;
          plan.redirects.push(...redirectsTo(row.previous_slug, plan.canonicalPath));
        }
      }
    }
    return plans;
  }
  async resolve(slug: string): Promise<{ kind: 'page' | 'redirect'; path: string; contentId: string } | null> {
    eventPath(slug);
    const row = await this.db.prepare(`SELECT owner.content_id, current.slug FROM event_url_owners AS owner
      JOIN event_canonical_urls AS current ON current.content_id = owner.content_id WHERE owner.slug = ?`).bind(slug)
      .first<{ content_id: string; slug: string }>();
    return row ? { kind: row.slug === slug ? 'page' : 'redirect', path: eventPath(row.slug), contentId: row.content_id } : null;
  }
}
