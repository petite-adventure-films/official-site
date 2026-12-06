import { slugIssue } from '../src/features/content/slug';
import { isArticleType, type ArticleDraft, type ArticleType } from '../src/features/articles/draft';
import { validateArticleDraft, validYouTubeId } from './article-draft';
import type { Database } from './repositories/content-drafts';
import { validateDraftReferences } from './services/draft-references';
export type ArticlePublication = { type: ArticleType; payloadSchemaVersion: string; content: ArticleDraft };
export const articlePrefix = { news: 'cms-news/', pressCoverage: 'cms-media/', video: 'cms-channel/' } as const;
export function articleTarget(type: ArticleType, content: ArticleDraft, id: string) {
  return articlePrefix[type] + (type === 'news' ? id : content.slug);
}
function validPublication(type: ArticleType, value: unknown): value is ArticleDraft {
  if (!validateArticleDraft(type, value) || !value.title.trim()) return false;
  if (type !== 'news' && (!value.slug || slugIssue(value.slug))) return false;
  if (type === 'video' && !validYouTubeId(value.youtubeId)) return false;
  if (type === 'pressCoverage' && value.youtubeId && !validYouTubeId(value.youtubeId)) return false;
  return true;
}
export async function prepareArticlePublication(db: Database, type: ArticleType, payload: unknown, contentId?: string): Promise<ArticlePublication> {
  if (type !== 'news' && contentId && validateArticleDraft(type, payload) && payload.slug === undefined) payload = { ...payload, slug: contentId };
  // The old video intake sometimes stored an exact watch URL in the ID field.
  // Normalize only an unchanged, provenance-backed value; keep the draft/raw ledger intact.
  if (type === 'video' && contentId && validateArticleDraft(type, payload) && typeof payload.youtubeId === 'string' && !validYouTubeId(payload.youtubeId)) {
    const table = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='wordpress_article_imports'").first();
    const imported = table ? await db.prepare("SELECT source_row FROM wordpress_article_imports WHERE content_id = ? AND type = 'video' AND source_status = 'publish'").bind(contentId).first<{ source_row: string }>() : null;
    if (imported && JSON.parse(imported.source_row).candidate.youtubeId === payload.youtubeId) {
      try {
        const url = new URL(payload.youtubeId);
        const id = url.searchParams.get('v');
        if (url.protocol === 'https:' && ['www.youtube.com', 'youtube.com'].includes(url.hostname) &&
            url.pathname === '/watch' && !url.username && !url.password && !url.port && !url.hash &&
            [...url.searchParams.keys()].length === 1 && validYouTubeId(id)) payload = { ...payload, youtubeId: id! };
      } catch { /* Unknown legacy values remain invalid. */ }
    }
  }
  if (!validPublication(type, payload)) throw new Error('invalid_article_publication');
  await validateDraftReferences(db, type, payload);
  return { type, payloadSchemaVersion: `${type}-publication/v1`, content: structuredClone(payload) };
}
export function articleDraftFromPublication(type: ArticleType, value: unknown): ArticleDraft | null {
  if (!value || typeof value !== 'object') return null;
  const p = value as Partial<ArticlePublication>;
  return isArticleType(p.type) && p.type === type && p.payloadSchemaVersion === `${type}-publication/v1` && validPublication(type, p.content) ? p.content : null;
}
