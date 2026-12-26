import type { EnglishText } from '../../src/features/english/model';
import { activePublicationReads } from './active-publications';
import { bodyAssetReferences } from '../../../packages/content-schema/body-media';
import { legacyBlogMetadata } from './legacy-blog';
import { newsArchivePath } from '../../../packages/content-schema/publication-paths';
import { isArticleType, type ArticleDraft, type ArticleType } from '../../src/features/articles/draft';
import { articleDraftFromPublication, articleTarget } from '../article-publication';
import type { MediaBucket } from '../routes/media';
import type { BodyNode } from '../../src/features/blog/draft';
import { blogDraftFromPublication, localBlogSlugPrefix } from '../blog-publication';
import type { Database } from '../repositories/content-drafts';
import type { Delivery } from './publication';
import type { CmsEventSnapshot } from '../../../packages/content-schema/types/cms-events';
import { exportPublishedEvents } from './publication-export';
import { PublicationUrls, publicationPath } from './publication-urls';
import { tags } from '../routes/tags';
import { publishedImportedRoutes } from './imported-routes';
import { importedPublicationDates } from './imported-publication-dates';
import { buildPublicationAssets } from './publication-assets';

export async function buildPublicationManifest(db: Database, media: MediaBucket | undefined, delivery: Delivery, target?: string, onlyCandidate = false, english?: {entries: Map<string,EnglishText>; publishedAt?:string}) {
  db = await activePublicationReads(db);
  const isWithdrawal=delivery.action==='withdraw';
  const withdrawalTable=!onlyCandidate && await db.prepare("SELECT 1 FROM sqlite_master WHERE name='publication_withdrawals'").first();
  const withdrawals=withdrawalTable ? (await db.prepare('SELECT content_id,source_id,paths FROM publication_withdrawals').all<{content_id:string;source_id:number|null;paths:string}>()).results.filter(r=>r.content_id!==delivery.contentId) : [];
  if(isWithdrawal) {
    const frozen=(delivery.routes as typeof delivery.routes & {withdrawal?:{sourceId:number|null;paths:string[]}}).withdrawal;
    if(!frozen || !Array.isArray(frozen.paths) || !frozen.paths.length) throw Error('missing_withdrawal_plan');
    withdrawals.push({content_id:delivery.contentId,source_id:frozen.sourceId,paths:JSON.stringify(frozen.paths)});
  }
  const withdrawn=withdrawals.map(r=>({contentId:r.content_id,sourceId:r.source_id,paths:JSON.parse(r.paths) as string[]}));
  const imported = new Map((await publishedImportedRoutes(db, delivery.contentId, onlyCandidate)).map(r => [r.contentId, r]));
  const dates = await importedPublicationDates(db, delivery.contentId, onlyCandidate);
  const snapshot: CmsEventSnapshot = onlyCandidate
    ? { schemaVersion: 'cms-events/v1', events: [], filmTags: [], eventTags: [] }
    : await exportPublishedEvents(db, dates);
  const available = await tags(db);
  const taxonomy = target === 'migration' ? {
    filmTags: available.filmTags.map(({ id, name }) => ({ id, name })),
    blogCategories: (await db.prepare('SELECT id, name FROM blog_categories ORDER BY id').all<{ id: string; name: string }>()).results,
  } : undefined;
  const operation = await db.prepare('SELECT created_at FROM publication_operations WHERE id = ?').bind(delivery.operationId).first<{ created_at: string }>();
  if (!isWithdrawal && delivery.payload.type === 'event') {
    snapshot.events = [...snapshot.events.filter(event => event.id !== delivery.contentId),
      { id: delivery.contentId, publishedAt: dates.get(delivery.contentId) ?? operation!.created_at, payload: delivery.payload, ...(imported.has(delivery.contentId) ? { imported: imported.get(delivery.contentId)! } : {}) }];
  }
  if(isWithdrawal) snapshot.events=snapshot.events.filter(event=>event.id!==delivery.contentId);
  snapshot.filmTags = available.filmTags.filter(tag => onlyCandidate || snapshot.events.some(e => e.payload.filmTagIds.includes(tag.id))).map(({ id, name }) => ({ id, name }));
  snapshot.eventTags = available.eventTags.filter(tag => onlyCandidate || snapshot.events.some(e => e.payload.eventTagIds.includes(tag.id))).map(({ id, name }) => ({ id, name }));
  const published = onlyCandidate ? { results: [] } : await db.prepare(`SELECT s.content_id, r.payload, r.published_at, u.slug
    FROM publication_state s JOIN content_drafts d ON d.id = s.content_id AND d.type = 'blog'
    JOIN publication_revisions r ON r.id = s.revision_id AND r.content_id = s.content_id
    JOIN event_canonical_urls u ON u.content_id = s.content_id
    WHERE s.content_id <> ? ORDER BY s.content_id`).bind(delivery.contentId)
    .all<{ content_id: string; payload: string; published_at: string; slug: string }>();
  const publishedArticles = onlyCandidate ? { results: [] } : await db.prepare(`SELECT s.content_id, d.type, r.payload, r.published_at, u.slug
    FROM publication_state s JOIN content_drafts d ON d.id = s.content_id AND d.type IN ('news', 'pressCoverage', 'video')
    JOIN publication_revisions r ON r.id = s.revision_id AND r.content_id = s.content_id
    JOIN event_canonical_urls u ON u.content_id = s.content_id WHERE s.content_id <> ? ORDER BY s.content_id`)
    .bind(delivery.contentId).all<{ content_id: string; type: ArticleType; payload: string; published_at: string; slug: string }>();
  const routesById = await new PublicationUrls(db).planMany([
    ...snapshot.events.filter(event => event.id !== delivery.contentId)
      .map(event => ({ contentId: event.id, slug: event.payload.slug })),
    ...[...published.results, ...publishedArticles.results].map(row => ({ contentId: row.content_id, slug: row.slug })),
  ]);
  const legacyById = await legacyBlogMetadata(db, [
    ...published.results.map(row => row.content_id),
    ...(!isWithdrawal && delivery.payload.type === 'blog' ? [delivery.contentId] : []),
  ]);
  const redirects = [];
  for (const event of snapshot.events) redirects.push(...(event.id === delivery.contentId ? delivery.routes : routesById.get(event.id)!).redirects);
  const blogs = [];
  function translation(id:string) {
    const text=english?.entries.get(id);
    return text ? { english: text } : {};
  }
  for (const row of published.results) {
    const content = blogDraftFromPublication(JSON.parse(row.payload));
    if (!content || row.slug !== localBlogSlugPrefix + content.slug) throw new Error('invalid_blog_release');
    const routes = routesById.get(row.content_id)!;
    const legacy = legacyById.get(row.content_id);
    blogs.push({ ...translation(row.content_id), ...(imported.has(row.content_id) ? { imported: imported.get(row.content_id)! } : {}), path: routes.canonicalPath, content, publishedAt: legacy?.publishedAt ?? dates.get(row.content_id) ?? row.published_at, ...(legacy ? { legacy } : {}) });
    redirects.push(...routes.redirects);
  }
  if (!isWithdrawal && delivery.payload.type === 'blog') {
    const legacy = legacyById.get(delivery.contentId);
    blogs.push({ ...translation(delivery.contentId), ...(imported.has(delivery.contentId) ? { imported: imported.get(delivery.contentId)! } : {}), path: delivery.routes.canonicalPath, content: delivery.payload.content, publishedAt: legacy?.publishedAt ?? dates.get(delivery.contentId) ?? english?.publishedAt ?? operation!.created_at, ...(legacy ? { legacy } : {}) });
    redirects.push(...delivery.routes.redirects);
  }
  const articles: { type: ArticleType; path: string; content: ArticleDraft; publishedAt: string; imported?: Awaited<ReturnType<typeof publishedImportedRoutes>>[number] }[] = [];
  for (const row of publishedArticles.results) {
    const content = articleDraftFromPublication(row.type, JSON.parse(row.payload));
    if (!content || row.slug !== articleTarget(row.type, content, row.content_id)) throw new Error('invalid_article_release');
    const routes = routesById.get(row.content_id)!;
    articles.push({ ...(imported.has(row.content_id) ? { imported: imported.get(row.content_id)! } : {}), type: row.type, path: routes.canonicalPath, content, publishedAt: dates.get(row.content_id) ?? row.published_at });
    redirects.push(...routes.redirects);
  }
  if (!isWithdrawal && isArticleType(delivery.payload.type) && 'content' in delivery.payload) {
    articles.push({ ...(imported.has(delivery.contentId) ? { imported: imported.get(delivery.contentId)! } : {}), type: delivery.payload.type, path: delivery.routes.canonicalPath, content: delivery.payload.content, publishedAt: dates.get(delivery.contentId) ?? operation!.created_at });
    redirects.push(...delivery.routes.redirects);
  }
  const news = articles.filter(article => article.type === 'news').sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.path.localeCompare(b.path));
  news.forEach(article => { article.path = newsArchivePath(article.path.split('#cms-')[1], article.publishedAt); });
  let publicationAssets: Awaited<ReturnType<typeof buildPublicationAssets>> = { assets: [] };
  if (!onlyCandidate || target === 'migration') {
    const ids = new Set<string>();
    function collect(node: BodyNode) {
      for (const { id } of bodyAssetReferences(node)) ids.add(id);
    }
    for (const blog of blogs) { collect(blog.content.body.doc); if(blog.english) collect(blog.english.body.doc); }
    for (const article of articles) {
      collect(article.content.body.doc);
      if (article.content.articleBody) collect(article.content.articleBody.doc);
      for (const id of article.content.attachmentAssetIds ?? []) ids.add(id);
    }
    publicationAssets = await buildPublicationAssets(db, media, ids, target, onlyCandidate);
  }
  const base = onlyCandidate ? await db.prepare(`SELECT j.operation_id, j.attempt, j.release_hash
    FROM hosted_staging_jobs j JOIN publication_operations p ON p.id = j.operation_id
    WHERE j.state = 'succeeded' AND p.state = 'succeeded' AND p.attempt = j.attempt
    ORDER BY p.completed_at DESC, p.id DESC LIMIT 1`)
    .first<{ operation_id: string; attempt: number; release_hash: string }>() : null;
  if (onlyCandidate && !base) throw Error('publication_delta_base_unavailable');
  const previous = onlyCandidate ? await db.prepare(`SELECT u.slug
      FROM publication_state s JOIN event_canonical_urls u ON u.content_id = s.content_id
      WHERE s.content_id = ?`).bind(delivery.contentId).first<{ slug: string }>() : null;
  return { delivery, snapshot, redirects, blogs, articles, ...publicationAssets,
    ...(taxonomy ? { taxonomy } : {}),
    ...(base ? { delta: {
      previousPath: previous ? publicationPath(previous.slug) : null,
      buildDate: new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date(operation!.created_at)),
      base: { releaseId: `${base.operation_id}-${base.attempt}`, hash: base.release_hash },
    } } : {}),
    ...(withdrawn.length ? {withdrawn} : {}) };
}
