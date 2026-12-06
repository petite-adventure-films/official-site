import { activePublicationReads } from './active-publications';
import { currentWordpressReads } from './wordpress-current';
import type { Database } from '../repositories/content-drafts';
import { publicationPath } from './publication-urls';
import { slugIssue } from '../../src/features/content/slug';

type Link = { source_id: number; content_id: string; old_slug: string | null; anchor: string | null };
// Not exposed to editor input or HTTP. Only the immutable intake ledger supplies identity.
export async function linkImportedRoute(db: Database, sourceId: number, expectedRowHash: string, apply = false) {
  db = await currentWordpressReads(db);
  const row = await db.prepare('SELECT content_id, type, source_status, row_sha256, source_row FROM wordpress_article_imports WHERE source_id = ?')
    .bind(sourceId).first<{ content_id: string; type: string; source_status: string; row_sha256: string; source_row: string }>();
  if (!row || row.source_status !== 'publish' || row.row_sha256 !== expectedRowHash) throw Error('invalid_imported_route_source');
  const source = JSON.parse(row.source_row).source;
  let oldSlug: string | null = null;
  let anchor: string | null = null;
  if (row.type === 'news') {
    if (source.path !== null || source.anchor !== `news-${sourceId}`) throw Error('invalid_imported_route');
    anchor = source.anchor;
  } else if (row.type === 'blog') {
    if (typeof source.path !== 'string' || !/^\/[^/]+\/$/.test(source.path)) throw Error('invalid_imported_route');
    const slug = decodeURIComponent(source.path.slice(1, -1));
    if (slugIssue(slug)) throw Error('invalid_imported_route');
    oldSlug = `local-blog/${slug}`;
  } else {
    const section = { event: 'events', pressCoverage: 'media', video: 'channel' }[row.type];
    if (!section || source.path !== `/${section}/${sourceId}/`) throw Error('invalid_imported_route');
    oldSlug = ({ event: '', pressCoverage: 'cms-media/', video: 'cms-channel/' }[row.type] ?? '') + sourceId;
  }
  if (oldSlug && publicationPath(oldSlug) !== source.path) throw Error('invalid_imported_route');
  const link: Link = { source_id: sourceId, content_id: row.content_id, old_slug: oldSlug, anchor };
  const previous = await db.prepare('SELECT * FROM wordpress_route_links WHERE source_id = ?').bind(sourceId).first<Link>();
  if(previous && previous.content_id!==link.content_id) throw Error('imported_route_mismatch');
  if(previous && (previous.old_slug!==oldSlug || previous.anchor!==anchor)) {
    const alias=oldSlug && await db.prepare('SELECT 1 FROM wordpress_route_aliases WHERE old_slug=? AND source_id=? AND content_id=?').bind(oldSlug,sourceId,row.content_id).first();
    if(!alias)throw Error('imported_route_mismatch');
    return {...previous,existing:true};
  }
  if (!previous) {
    const owner = oldSlug ? await db.prepare('SELECT content_id, origin FROM event_url_owners WHERE slug = ?').bind(oldSlug).first<{ content_id: string | null; origin: string }>() : null;
    if ((owner && owner.content_id !== row.content_id && !(owner.origin === 'legacy' && owner.content_id === null)) ||
      await db.prepare('SELECT 1 FROM legacy_blog_links WHERE source_id = ?').bind(sourceId).first() ||
      await db.prepare("SELECT 1 FROM publication_operations WHERE state IN ('ready','delivering','unknown') OR (state = 'failed' AND expected_publication_version = COALESCE((SELECT version FROM publication_state WHERE content_id = publication_operations.content_id), 0)) LIMIT 1").first()) throw Error('wordpress_route_conflict');
    if (apply) await db.prepare('INSERT INTO wordpress_route_links VALUES (?, ?, ?, ?)').bind(sourceId, row.content_id, oldSlug, anchor).run();
  }
  return { ...link, existing: Boolean(previous) };
}

export async function registerImportedRoutes({ db, bytes, apply, limit, progress = () => {} }: { db: Database; bytes: string; apply: boolean; limit: number; progress?: (phase: string) => void }) {
  const requests: unknown = JSON.parse(bytes);
  if (!Array.isArray(requests) || !requests.length || requests.some(r => !r ||
    !Number.isSafeInteger(r.sourceId) || r.sourceId < 1 || !/^[a-f0-9]{64}$/.test(r.rowHash)) ||
    new Set(requests.map(r => r.sourceId)).size !== requests.length ||
    (apply && (!Number.isSafeInteger(limit) || limit < 1 || limit > requests.length))) throw Error('invalid_route_registration_input');
  // Validate the entire requested set before any mutation; triggers recheck races.
  const plans: Awaited<ReturnType<typeof linkImportedRoute>>[] = new Array(requests.length);
  let next = 0, checked = 0;
  progress('preflight:0');
  // Independent read-only checks use four bounded lanes. Mutations remain sequential.
  const checks = await Promise.allSettled(Array.from({ length: Math.min(4, requests.length) }, async () => {
    while (next < requests.length) {
      const index = next++, request = requests[index];
      plans[index] = await linkImportedRoute(db, request.sourceId, request.rowHash);
      checked++;
      if (checked % 25 === 0 || checked === requests.length) progress(`preflight:${checked}`);
    }
  }));
  for (const check of checks) if (check.status === 'rejected') throw check.reason;
  const slugs = plans.map(p => p.old_slug).filter(s => s !== null);
  if (new Set(slugs).size !== slugs.length) throw Error('duplicate_imported_route');
  const mappings = [];
  if (apply) for (const plan of plans.slice(0, limit)) {
    // Provenance and existing links are immutable. The INSERT trigger rechecks
    // ownership, source/type/status and pending publications at commit time.
    if (!plan.existing) await db.prepare('INSERT INTO wordpress_route_links VALUES (?, ?, ?, ?)')
      .bind(plan.source_id, plan.content_id, plan.old_slug, plan.anchor).run();
    mappings.push(plan);
    if (mappings.length % 25 === 0 || mappings.length === limit) progress(`apply:${mappings.length}`);
  }
  return { schemaVersion: 'wordpress-route-registration/v1', checked: plans.length,
    registered: mappings.filter(r => !r.existing).length, existing: mappings.filter(r => r.existing).length, mappings: apply ? mappings : plans };
}

export async function publishedImportedRoutes(db: Database, candidateId?: string, onlyCandidate = false) {
  db = await activePublicationReads(db);
  db = await currentWordpressReads(db);
  const table = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='wordpress_route_links'").first();
  if (!table) return [];
  const rows = await db.prepare(`SELECT l.*, i.type FROM wordpress_route_links l
    JOIN wordpress_article_imports i ON i.source_id = l.source_id AND i.content_id = l.content_id
    WHERE i.source_status = 'publish' AND ${onlyCandidate ? 'l.content_id = ?' : `(l.content_id = ? OR EXISTS
      (SELECT 1 FROM publication_state s WHERE s.content_id = l.content_id))`} ORDER BY l.source_id`)
    .bind(candidateId ?? null).all<Link & { type: string }>();
  return rows.results.map(r => ({ sourceId: r.source_id, contentId: r.content_id, type: r.type,
    path: r.old_slug ? publicationPath(r.old_slug) : null, anchor: r.anchor }));
}
