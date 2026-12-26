import {
  blank,
  split,
  copyOf,
  languages,
  release,
  differs,
  type Article,
  type Versions,
  type Lang,
  type Copy,
} from '../../src/features/english/editions';
import { emptyBlogDraft, type BlogDraft } from '../../src/features/blog/draft';
import { slugIssue } from '../../src/features/content/slug';
import { HttpError, type Actor } from '../auth';
import {
  ContentDraftRepository,
  fingerprint,
  type Database,
} from '../repositories/content-drafts';
import { validateBlogDraft } from '../blog-draft';
import { validateDraftReferences } from '../services/draft-references';
import { translateBlog, type TranslationAI } from '../services/translate-blog';
import { readJson } from './json';

const conflict = () => new HttpError(409, 'conflict');
const bad = (code = 'invalid_payload') => new HttpError(422, code);
type Stored = {
  id: string;
  version: number;
  draft: string;
  live: string;
  operation: string;
};
const parse = (r: Stored): Article => ({
  ...r,
  draft: JSON.parse(r.draft),
  live: JSON.parse(r.live),
});
export async function article(db: Database, id: string): Promise<Article> {
  const stored = await db
    .prepare(
      'SELECT id,version,draft,live,operation FROM blog_editions WHERE id=?',
    )
    .bind(id)
    .first<Stored>();
  if (stored) return parse(stored);
  const old = await new ContentDraftRepository(db).get(id);
  const a = blank(id);
  if (!old) return a;
  if (old.type !== 'blog') throw bad();
  const { copy, fields } = split(old.payload as BlogDraft);
  a.draft = { fields, ja: { ...copy, edited: old.updatedAt } };
  const jp = await db
    .prepare(
      "SELECT r.payload,COALESCE(strftime('%Y-%m-%dT00:00:00.000Z', replace(json_extract(i.source_row, '$.source.published'), '/', '-')),r.published_at) published_at FROM active_publications p JOIN publication_revisions r ON r.id=p.revision_id LEFT JOIN wordpress_current_imports i ON i.content_id=p.content_id AND i.source_status='publish' WHERE p.content_id=?",
    )
    .bind(id)
    .first<{ payload: string; published_at: string }>();
  if (jp) {
    const current = split(JSON.parse(jp.payload).content);
    a.live = {
      fields: current.fields,
      ja: {
        ...current.copy,
        edited: jp.published_at,
        published: jp.published_at,
      },
    };
  }
  const en = await db
    .prepare(
      'SELECT payload,created_at FROM blog_english_operations WHERE content_id=? AND payload IS NOT NULL ORDER BY version DESC LIMIT 1',
    )
    .bind(id)
    .first<{ payload: string; created_at: string }>();
  if (en) a.draft.en = { ...JSON.parse(en.payload), edited: en.created_at };
  const live = await db
    .prepare(
      'SELECT o.payload,r.created_at FROM blog_english_live l JOIN blog_english_releases r ON l.release_id=r.id JOIN blog_english_operations o ON o.content_id=l.content_id AND o.version=r.revision WHERE l.content_id=?',
    )
    .bind(id)
    .first<{ payload: string; created_at: string }>();
  if (live)
    a.live.en = {
      ...JSON.parse(live.payload),
      edited: live.created_at,
      published: live.created_at,
    };
  return a;
}

async function validate(db: Database, value: Versions) {
  const { thumbnail, ...fields } = value.fields;
  if ('title' in fields || 'body' in fields) throw bad();
  if (thumbnail !== undefined) {
    if (
      typeof thumbnail !== 'string' ||
      !/^asset_[a-f0-9]{32}$/.test(thumbnail) ||
      !(await db
        .prepare(
          "SELECT 1 FROM media_uploads WHERE id=? AND json_extract(asset_json,'$.kind')='image'",
        )
        .bind(thumbnail)
        .first())
    )
      throw bad('invalid_asset');
  }
  for (const lang of languages) {
    const payload = { ...fields, ...copyOf(value[lang] ?? emptyBlogDraft()) };
    if (!validateBlogDraft(payload)) throw bad();
    await validateDraftReferences(db, 'blog', payload);
  }
}
async function saveDraft(
  db: Database,
  a: Article,
  data: Versions,
  now: string,
) {
  if (
    !data?.fields ||
    typeof data.fields !== 'object' ||
    Array.isArray(data.fields)
  )
    throw bad();
  const draft: Versions = { fields: data.fields };
  for (const l of languages) {
    const input = data[l],
      before = a.draft[l];
    if (!input) {
      if (before) throw bad();
      continue;
    }
    if (typeof input.title !== 'string' || !input.body) throw bad();
    const text = copyOf(input);
    draft[l] = {
      ...text,
      edited: before && !differs(copyOf(before), text) ? before.edited : now,
      ...(before?.source ? { source: before.source } : {}),
    };
  }
  await validate(db, draft);
  a.draft = draft;
}
export async function editionApi(
  request: Request,
  db: Database,
  actor: Actor,
  id: string,
  ai?: TranslationAI,
) {
  const a = await article(db, id);
  if (request.method === 'GET') return Response.json(a);
  if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  const input = await readJson(request, 950000);
  if (
    !input ||
    typeof input.operation !== 'string' ||
    !/^[-a-f0-9]{36}$/i.test(input.operation)
  )
    throw bad();
  const operation = await fingerprint([actor.id, input]);
  if (a.operation === operation) return Response.json(a);
  if (input.version !== a.version) throw conflict();
  const now = new Date().toISOString();
  switch (input.action) {
    case 'save':
      await saveDraft(db, a, input.draft, now);
      break;
    case 'translate': {
      if (!a.draft.ja || (a.draft.en && input.replace !== true)) throw bad();
      const original = copyOf(a.draft.ja);
      const translated: Copy = await translateBlog(db, ai, original);
      a.draft.en = { ...translated, edited: now, source: a.draft.ja.edited };
      await validate(db, a.draft);
      break;
    }
    case 'publish': {
      if (!Array.isArray(input.selected)) throw bad();
      try {
        a.live = release(a, input.selected, now);
      } catch {
        throw bad('check_publication');
      }
      const slug = a.live.fields.slug ?? id;
      if (
        slugIssue(slug) ||
        /^(en|blog|cms|api|ja|events|films|news|media|channel|shop|director)$/i.test(
          slug,
        )
      )
        throw bad('invalid_slug');
      if (
        await db
          .prepare(
            'SELECT 1 FROM event_url_owners WHERE slug=? AND content_id IS NOT ?',
          )
          .bind('local-blog/' + slug, id)
          .first()
      )
        throw bad('url_reserved');
      await validate(db, a.live);
      break;
    }
    case 'withdraw': {
      const lang: Lang = input.lang;
      if (!languages.includes(lang) || !a.live[lang]) throw bad();
      delete a.live[lang];
      break;
    }
    default:
      throw bad();
  }
  const slug = a.live.en || a.live.ja ? (a.live.fields.slug ?? id) : null;
  const encoded = JSON.stringify(a.draft);
  if (new TextEncoder().encode(encoded).length > 900000) throw bad();
  try {
    const stmt =
      a.version === 0
        ? db
            .prepare(
              'INSERT INTO blog_editions(id,version,actor,operation,created,updated,draft,live,slug) VALUES(?,1,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING id',
            )
            .bind(
              id,
              actor.id,
              operation,
              now,
              now,
              encoded,
              JSON.stringify(a.live),
              slug,
            )
        : db
            .prepare(
              'UPDATE blog_editions SET version=version+1,actor=?,operation=?,updated=?,draft=?,live=?,slug=? WHERE id=? AND version=? RETURNING id',
            )
            .bind(
              actor.id,
              operation,
              now,
              encoded,
              JSON.stringify(a.live),
              slug,
              id,
              a.version,
            );
    if (!(await stmt.first())) throw conflict();
  } catch (e) {
    if (/constraint failed.*(slug|article)/i.test(String(e)))
      throw bad('url_reserved');
    throw e;
  }
  return Response.json({ ...a, operation, version: a.version + 1 });
}

// Project a single CMS row, without manufacturing a Japanese translation.
export async function editionList(db: Database, url: URL) {
  const page = Number(url.searchParams.get('page') ?? 1),
    q = url.searchParams.get('q') ?? '';
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1000000 ||
    q.length > 200
  )
    throw bad();
  const cte = `WITH articles AS (
 SELECT d.id,d.version,d.created_at created,d.updated_at updated,d.payload,COALESCE(strftime('%Y-%m-%dT00:00:00.000Z', replace(json_extract(i.source_row, '$.source.published'), '/', '-')), r.published_at) published
 FROM content_drafts d LEFT JOIN active_publications p ON p.content_id=d.id LEFT JOIN publication_revisions r ON r.id=p.revision_id LEFT JOIN wordpress_current_imports i ON i.content_id=p.content_id AND i.source_status='publish'
 WHERE d.type='blog' AND NOT EXISTS(SELECT 1 FROM blog_editions b WHERE b.id=d.id)
 UNION ALL SELECT id,version,created,updated,json_set(json_extract(draft,'$.fields'),'$.title',COALESCE(NULLIF(json_extract(draft,'$.ja.title'),''),json_extract(draft,'$.en.title'),''),'$.body',COALESCE(json_extract(draft,'$.ja.body'),json_extract(draft,'$.en.body'))),max(coalesce(json_extract(live,'$.ja.published'),''),coalesce(json_extract(live,'$.en.published'),'')) FROM blog_editions
 )`;
  const where =
    " WHERE (?='' OR instr(lower(json_extract(payload,'$.title')),lower(?))>0 OR instr(lower((SELECT group_concat(value,'') FROM json_tree(articles.payload,'$.body.doc') WHERE key='text' AND type='text')),lower(?))>0)";
  const counts = await db
    .prepare(
      cte +
        ' SELECT (SELECT count(*) FROM articles) total,count(*) count FROM articles' +
        where,
    )
    .bind(q, q, q)
    .first();
  const { results } = await db
    .prepare(
      cte +
        ' SELECT * FROM articles' +
        where +
        " ORDER BY NULLIF(published,'') DESC,created DESC,id DESC LIMIT 20 OFFSET ?",
    )
    .bind(q, q, q, (page - 1) * 20)
    .all<{ payload: string; published: string }>();
  return Response.json({
    ...counts,
    page,
    pageSize: 20,
    items: results.map((r) => ({
      ...r,
      payload: JSON.parse(r.payload),
      published: !!r.published,
    })),
  });
}
