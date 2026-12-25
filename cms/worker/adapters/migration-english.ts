import { createBodyRenderer } from '../../../site/src/lib/cms-body-renderer';
import { publicationDateLabel } from '../../../site/src/lib/publication-date';
import type { EnglishText } from '../../src/features/english/model';
import type { Database } from '../repositories/content-drafts';
import type { EnglishCandidate } from '../services/english-snapshot';
import type { EnglishDelivery } from '../services/english-publication';
import { publicationTarget } from '../services/publication-target';
import { publicationPath } from '../services/publication-urls';
import type { Delivery, DeliveryResult } from '../services/publication';
import { localBlogSlugPrefix } from '../blog-publication';
import { HttpError } from '../auth';

const target = publicationTarget('migration');
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const render = createBodyRenderer((id) => {
  if (typeof id !== 'string' || !/^asset_[a-f0-9]{32}$/.test(id)) throw Error('invalid_asset');
  return '/api/media/' + id + '/file';
});
const live = ` FROM blog_english_live l JOIN blog_english_releases r ON r.id=l.release_id AND r.state='succeeded'
 JOIN blog_english_operations o ON o.content_id=l.content_id AND o.version=r.revision
 JOIN event_canonical_urls u ON u.content_id=l.content_id
 JOIN active_publications p ON p.content_id=l.content_id
 JOIN publication_revisions j ON j.id=p.revision_id AND j.content_id=p.content_id`;
const policy =
  "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

// The authenticated migration CMS reads the live pointer directly. No production build is dispatched.
export class MigrationEnglish implements EnglishDelivery {
  readonly localSiteOrigin = target.cmsOrigin;
  constructor(
    private db: Database,
    private assets: { fetch(req: Request): Promise<Response> },
  ) {}
  private async shell(title: string, body: string, date?: string, ja = '/blog/', preview = false) {
    const file = await this.assets.fetch(new Request(target.cmsOrigin + '/english-shell.txt'));
    let html = await file.text();
    if (!file.ok || !html.includes('PAFEN_CONTENT')) throw Error('missing_article_template');
    html = html.replace(
      /href="\/(?!en\/)([^"]*)"/g,
      (_, path) =>
        'href="' + target.siteOrigin + (path === 'cms-preview/' ? escape(ja) : '/' + path) + '"',
    );
    if (preview)
      html = html.replace(
        /<head[^>]*>/i,
        (t) => t + '<meta http-equiv="Content-Security-Policy" content="' + policy + '">',
      );
    const slots: Record<string, string> = {
      PAFEN_TITLE: escape(title),
      PAFEN_CONTENT: body,
      PAFEN_TIME: date
        ? '<time datetime="' + escape(date) + '">' + escape(publicationDateLabel(date)) + '</time>'
        : '',
    };
    html = html.replace(/PAFEN_(TITLE|CONTENT|TIME)/g, (k) => slots[k]);
    return preview ? html.replace(/<a\b[^>]*>/gi, '<a>') : html;
  }
  async previewEnglish(text: EnglishText, date?: string) {
    return { html: await this.shell(text.title, render(text.body.doc), date, undefined, true) };
  }
  async deploy(d: Delivery, candidate?: EnglishCandidate): Promise<DeliveryResult> {
    const result = {
      operationId: d.operationId,
      attempt: d.attempt,
      hash: d.hash,
      receipt: 'migration-d1:' + d.operationId,
    };
    try {
      if (!candidate || d.routes.canonicalPath === '/blog/') throw Error('invalid_path');
      if (candidate.text) await this.previewEnglish(candidate.text, candidate.publishedAt);
      // The service's conditional success update and D1 trigger activate the revision atomically.
      return { ...result, status: 'succeeded' };
    } catch {
      return { ...result, status: 'failed' };
    }
  }
  async inspectEnglish() {
    return { status: 'missing' as const };
  }
  async page(request: Request) {
    if (!['HEAD', 'GET'].includes(request.method)) throw new HttpError(405, 'method_not_allowed');
    const path = new URL(request.url).pathname;
    let html: string;
    if (path === '/en/' || path === '/en/blog/') {
      const { results } = await this.db
        .prepare(
          "SELECT u.slug,json_extract(o.payload,'$.title') AS title" +
            live +
            ' ORDER BY j.published_at DESC',
        )
        .all<{ slug: string; title: string }>();
      const list = results
        .map(
          (row) =>
            '<li><a href="/en' +
            escape(publicationPath(row.slug)) +
            '">' +
            escape(row.title) +
            '</a></li>',
        )
        .join('');
      html = await this.shell(
        'Blog',
        list ? '<ul>' + list + '</ul>' : '<p>No published articles yet.</p>',
      );
    } else {
      const match = path.match(/^\/en\/([^/]+)\/$/);
      if (!match) throw new HttpError(404, 'not_found');
      let name: string;
      try {
        name = decodeURIComponent(match[1]);
      } catch {
        throw new HttpError(404, 'not_found');
      }
      const row = await this.db
        .prepare('SELECT o.payload,j.published_at,u.slug' + live + ' WHERE u.slug=?')
        .bind(localBlogSlugPrefix + name)
        .first<{ payload: string; published_at: string; slug: string }>();
      if (!row) throw new HttpError(404, 'not_found');
      const text: EnglishText = JSON.parse(row.payload);
      html = await this.shell(
        text.title,
        render(text.body.doc),
        row.published_at,
        publicationPath(row.slug),
      );
    }
    return new Response(request.method === 'HEAD' ? null : html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy },
    });
  }
}
