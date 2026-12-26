import { article } from './blog-editions';
import { HttpError } from '../auth';
import type { Database } from '../repositories/content-drafts';
import type { Fields, Lang } from '../../src/features/english/editions';
import { createBodyRenderer } from '../../../site/src/lib/cms-body-renderer';
import { publicationTarget } from '../services/publication-target';
const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const render = createBodyRenderer((id) => {
  if (typeof id !== 'string' || !/^asset_[a-f0-9]{32}$/.test(id))
    throw Error('invalid_asset');
  return '/api/media/' + id + '/file';
});
async function metadata(db: Database, fields: Fields) {
  const category = fields.categoryId
    ? await db
        .prepare('SELECT name FROM blog_categories WHERE id=?')
        .bind(fields.categoryId)
        .first<{ name: string }>()
    : null;
  const tags = await db
    .prepare(
      "SELECT name FROM tags WHERE (kind='film' AND id IN (SELECT value FROM json_each(?))) OR (kind='event' AND id IN (SELECT value FROM json_each(?)))",
    )
    .bind(JSON.stringify(fields.filmTagIds), JSON.stringify(fields.eventTagIds))
    .all<{ name: string }>();
  const labels = [category?.name, ...tags.results.map((t) => t.name)]
    .filter(Boolean)
    .map((n) => esc(n!));
  return (
    (fields.isRecommended ? '⭐️ ' : '') +
    (labels.length ? '<p class="text-xs">' + labels.join(' · ') + '</p>' : '') +
    (fields.thumbnail
      ? '<img src="/api/media/' +
        encodeURIComponent(fields.thumbnail) +
        '/file" alt="">'
      : '')
  );
}
const missing = () => new HttpError(404, 'not_found');
type Assets = { fetch(req: Request): Promise<Response> };
const pages = `SELECT id,slug,json_extract(live,'$.ja.title') ja,json_extract(live,'$.en.title') en,json_extract(live,'$.ja.published') jpdate,json_extract(live,'$.en.published') endate FROM blog_editions
 UNION ALL SELECT p.content_id,substr(u.slug,12),json_extract(r.payload,'$.content.title'),json_extract(o.payload,'$.title'),r.published_at,e.created_at
 FROM active_publications p JOIN publication_revisions r ON r.id=p.revision_id JOIN event_canonical_urls u ON u.content_id=p.content_id
 LEFT JOIN blog_english_live l ON l.content_id=p.content_id LEFT JOIN blog_english_releases e ON e.id=l.release_id LEFT JOIN blog_english_operations o ON o.content_id=l.content_id AND o.version=e.revision
 WHERE u.slug LIKE 'local-blog/%' AND NOT EXISTS(SELECT 1 FROM blog_editions b WHERE b.id=p.content_id)`;
export async function editionPage(req: Request, db: Database, assets?: Assets) {
  const url = new URL(req.url);
  const match = url.pathname.match(/^\/(en|ja)\/([^/]*)\/?$/);
  if (!match || !['HEAD', 'GET'].includes(req.method)) throw missing();
  const lang = match[1] as Lang,
    other = lang === 'ja' ? 'en' : 'ja';
  let slug: string;
  try {
    slug = decodeURIComponent(match[2]);
  } catch {
    throw missing();
  }
  const preview = slug === 'preview' && url.searchParams.has('draft');
  let title = lang === 'ja' ? 'ブログ' : 'Blog',
    body = '',
    date = '',
    alternate = '';
  if (preview) {
    const id = url.searchParams.get('draft')!;
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw missing();
    const { draft } = await article(db, id);
    const text = draft[lang];
    if (!text) throw missing();
    title = text.title;
    body = (await metadata(db, draft.fields)) + render(text.body.doc);
  } else if (!slug || slug === 'blog') {
    const { results } = await db
      .prepare(
        `SELECT slug,${lang} title FROM (${pages}) WHERE ${lang} IS NOT NULL ORDER BY ${lang === 'ja' ? 'jpdate' : 'endate'} DESC`,
      )
      .all<{ slug: string; title: string }>();
    body =
      '<ul>' +
      results
        .map(
          (r) =>
            '<li><a href="/' +
            lang +
            '/' +
            encodeURIComponent(r.slug) +
            '/">' +
            esc(r.title) +
            '</a></li>',
        )
        .join('') +
      '</ul>';
    alternate = '/' + other + '/blog/';
  } else {
    const row =
      (await db
        .prepare(
          'SELECT id,blog_editions.slug FROM blog_editions JOIN blog_edition_paths ON article=id WHERE blog_edition_paths.slug=?',
        )
        .bind(slug)
        .first<{ id: string; slug: string }>()) ??
      (await db
        .prepare('SELECT id,slug FROM (' + pages + ') WHERE slug=?')
        .bind(slug)
        .first<{ id: string; slug: string }>());
    if (!row) throw missing();
    const { live } = await article(db, row.id),
      text = live[lang];
    if (!text) throw missing();
    if (slug !== row.slug)
      return Response.redirect(
        new URL('/' + lang + '/' + encodeURIComponent(row.slug) + '/', url),
        302,
      );
    title = text.title;
    date = text.published ?? '';
    body = (await metadata(db, live.fields)) + render(text.body.doc);
    if (live[other])
      alternate = '/' + other + '/' + encodeURIComponent(slug) + '/';
  }
  const origin = publicationTarget('migration').cmsOrigin;
  let html = assets
    ? await (
        await assets.fetch(
          new Request(
            origin +
              (lang === 'ja' ? '/japanese-shell.txt' : '/english-shell.txt'),
          ),
        )
      ).text()
    : '';
  if (!html.includes('PAFEN_CONTENT'))
    html =
      '<html lang="en"><head><title>PAFEN_TITLE</title></head><body><a href="/cms-preview/">日本語</a><h1>PAFEN_TITLE</h1>PAFEN_TIME PAFEN_CONTENT</body></html>';
  html = html
    .replace(/<a href="\/(?:en\/)?cms-preview\/"[^>]*>[^<]*<\/a>/g, () =>
      alternate
        ? '<a href="' +
          alternate +
          '">' +
          (other === 'en' ? 'English' : '日本語') +
          '</a>'
        : '',
    )
    .replace(/<link[^>]+(?:canonical|hreflang)[^>]*>/g, '')
    .replace('lang="en"', 'lang="' + lang + '"')
    .replaceAll('href="/blog/"', 'href="/ja/blog/"')
    .replaceAll('href="/en/blog/"', 'href="/' + lang + '/blog/"');
  html = html
    .replace(
      /href="\/(?!en\/|ja\/)([^"]*)"/g,
      (_, path) =>
        'href="' + publicationTarget('migration').siteOrigin + '/' + path + '"',
    )
    .replace(/<meta property="og:url"[^>]*>/gi, '');
  if (lang === 'ja')
    html = html.replaceAll('en_US', 'ja_JP').replaceAll('>BLOG<', '>ブログ<');
  const path = '/' + lang + '/' + encodeURIComponent(slug || 'blog') + '/';
  const meta =
    '<link rel="canonical" href="' +
    url.origin +
    path +
    '">' +
    (alternate
      ? '<link rel="alternate" hreflang="' +
        lang +
        '" href="' +
        url.origin +
        path +
        '"><link rel="alternate" hreflang="' +
        other +
        '" href="' +
        url.origin +
        alternate +
        '">'
      : '');
  html = html.replace('</head>', meta + '</head>');
  if (preview) html = html.replace(/<a\b[^>]*>/gi, '<a>');
  const parts: Record<string, string> = {
    PAFEN_TITLE: esc(title),
    PAFEN_CONTENT: body,
    PAFEN_TIME: date ? '<time>' + esc(date.slice(0, 10)) + '</time>' : '',
  };
  return new Response(
    req.method === 'HEAD'
      ? null
      : html.replace(/PAFEN_(TITLE|CONTENT|TIME)/g, (k) => parts[k]),
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy':
          "default-src 'none'; frame-src https://www.youtube.com https://player.vimeo.com; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
