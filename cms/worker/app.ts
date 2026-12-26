import {editionApi,editionList,article} from './routes/blog-editions';
import {editionPage} from './routes/edition-pages';
import type {TranslationAI} from './services/translate-blog';
import type { EnglishDelivery } from './services/english-publication';
import { reconcileEnglishPublication } from './services/english-publication';
import { englishPublication } from './routes/english-publication';
import { englishDrafts } from './routes/english-drafts';
import { backups, type BackupService } from './routes/backups';
import { enforceMutationRequest, HttpError, type Actor } from './auth';
import { ContentDraftRepository, type Database } from './repositories/content-drafts';
import { publicationCheck } from './routes/publication-check';
import { publication } from './routes/publication';
import type { PublicationDelivery } from './services/publication';
import { contents } from './routes/contents';
import { history } from './routes/history';
import { duplicate } from './routes/duplicate';
import { tags } from './routes/tags';
import { media, type MediaEnvironment } from './routes/media';
import { wordpressLink } from './routes/wordpress-links';
export type AppEnvironment = MediaEnvironment & { EDITIONS?:boolean; AI?:TranslationAI;  ENGLISH_DRAFTS?: boolean; ENGLISH_PUBLICATION?: EnglishDelivery; BACKUPS?: BackupService; DB?: Database; PUBLICATION?: PublicationDelivery; ASSETS?: { fetch(request: Request): Promise<Response> } };
export async function handleAuthenticated(request: Request, env: AppEnvironment, actor: Actor, origin: string) {
  enforceMutationRequest(request, origin);
  const path = new URL(request.url).pathname;
  if(env.EDITIONS&&env.DB){
    if(path.startsWith('/en/')||path.startsWith('/ja/'))return editionPage(request,env.DB,env.ASSETS);
    const route=path.match(/^\/api\/editions\/([a-f0-9-]{36})$/i);
    if(route)return editionApi(request,env.DB,actor,route[1],env.AI);
    if(request.method==='GET'&&path==='/api/contents'&&new URL(request.url).searchParams.get('type')==='blog')return editionList(env.DB,new URL(request.url));
    const detail=path.match(/^\/api\/contents\/([a-f0-9-]{36})$/i);
    if(detail&&request.method==='GET'&&await env.DB.prepare('SELECT 1 FROM blog_editions WHERE id=?').bind(detail[1]).first()){
      const a=await article(env.DB,detail[1]);
      return Response.json({id:a.id,type:'blog',payloadSchemaVersion:'blog-draft/v1',version:a.version,payload:{...a.draft.fields,...(a.draft.ja??a.draft.en)}});
    }
  }
  if (path === '/api/backups' || path.startsWith('/api/backups/')) return backups(request, env.BACKUPS, actor.id);
  if (path === '/api/wordpress-links/open') {
    if (!env.DB) throw new HttpError(503, 'storage_unavailable');
    return wordpressLink(request, env.DB);
  }
  if (path === '/api/media' || path.startsWith('/api/media/')) {
    if (!env.DB) throw new HttpError(503, 'storage_unavailable');
    return media(request, env.DB, env, actor);
  }
  if (path === '/api/publication' && request.method === 'GET') return Response.json({ enabled: ['blog', 'news', 'pressCoverage', 'video'].includes(new URL(request.url).searchParams.get('type') ?? '') ? Boolean(env.PUBLICATION?.supportsLocalBlog) : Boolean(env.PUBLICATION) });
  if (path === '/api/session' && request.method === 'GET') return Response.json({ user: actor, editions: env.EDITIONS || undefined, englishDrafts: env.ENGLISH_DRAFTS || undefined, backups: env.BACKUPS ? true : undefined });
  if (path === '/api/tags' && request.method === 'GET') {
    if (!env.DB) throw new HttpError(503, 'storage_unavailable');
    return Response.json(await tags(env.DB));
  }
  if (path === '/api/categories' && request.method === 'GET') {
    if (!env.DB) throw new HttpError(503, 'storage_unavailable');
    return Response.json({ items: (await env.DB.prepare('SELECT id, name FROM blog_categories ORDER BY rowid').all()).results });
  }
  if (path.startsWith('/api/contents')) {
    if (!env.DB) throw new HttpError(503, 'storage_unavailable');
    if (env.ENGLISH_PUBLICATION && request.method === 'POST' && path.endsWith('/publication')) {
      await reconcileEnglishPublication(env.DB, env.ENGLISH_PUBLICATION);
    }
    const englishRelease=path.match(/^\/api\/contents\/([0-9a-f-]{36})\/english\/(publication|preview)$/i);
    if(englishRelease){
      if(!env.ENGLISH_PUBLICATION || !env.ENGLISH_DRAFTS)throw new HttpError(404,'not_found');
      return englishPublication(request,env.DB,actor,englishRelease[1],env.ENGLISH_PUBLICATION,englishRelease[2]==='preview');
    }
    const english = path.match(/^\/api\/contents\/([0-9a-f-]{36})\/english$/i);
    if (english) {
      if (env.ENGLISH_DRAFTS !== true) throw new HttpError(404, 'not_found');
      return englishDrafts(request, env.DB, actor, english[1]);
    }
    const action = path.match(/^\/api\/contents\/([0-9a-f-]{36})\/(publication|check-publication)$/i);
    if (action && !env.PUBLICATION?.supportsLocalBlog && ['blog', 'news', 'pressCoverage', 'video'].includes((await new ContentDraftRepository(env.DB).get(action[1]))?.type ?? '')) {
      if (action[2] === 'publication' && request.method === 'GET') return Response.json({ enabled: false, version: 0, published: false, url: null, operation: null });
      throw new HttpError(422, 'blog_operation_unavailable');
    }
    const publish = path.match(/^\/api\/contents\/([0-9a-f-]{36})\/publication$/i);
    if (publish) return publication(request, env.DB, actor, publish[1], env.PUBLICATION);
    const check = path.match(/^\/api\/contents\/([0-9a-f-]{36})\/check-publication$/i);
    if (check) return publicationCheck(request, env.DB, check[1], env.PUBLICATION?.supportsLocalBlog);
    const historyRoute = path.match(/^\/api\/contents\/([0-9a-f-]{36})\/(history|restore)$/i);
    if (historyRoute) return history(request, env.DB, actor, historyRoute[1], historyRoute[2]);
    const copy = path.match(/^\/api\/contents\/([0-9a-f-]{36})\/duplicate$/i);
    if (copy) return duplicate(request, env.DB, actor, copy[1]);
    return contents(request, env.DB, actor);
  }
  if (path.startsWith('/api/')) throw new HttpError(404, 'not_found');
  if (env.ASSETS && ['GET', 'HEAD'].includes(request.method)) return env.ASSETS.fetch(request);
  throw new HttpError(404, 'not_found');
}
export function errorResponse(error: unknown) {
  const failure = error instanceof HttpError ? error : new HttpError(503, 'unavailable');
  return Response.json({ error: failure.code }, { status: failure.status });
}
export function secureResponse(response: Response) {
  const result = new Response(response.body, response);
  result.headers.set('Cache-Control', 'no-store');
  result.headers.set('X-Content-Type-Options', 'nosniff');
  result.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return result;
}
