import { createBodyRenderer } from './cms-body-renderer';
export { createBodyRenderer };
import { readFile } from 'node:fs/promises';
import { type BlogDraft } from '../../../cms/src/features/blog/draft';
import { legacyWordPressContent } from './legacy-wp-content';

type Entry = {
  english?: Pick<BlogDraft,'title'|'body'>;
  imported?: import('../../../packages/content-schema/types/cms-events').ImportedRoute;
  path: string;
  legacy?: { id: number; slug: string; publishedAt: string };
  publishedAt: string;
  content: BlogDraft & { slug: string };
};
type ReleaseTaxonomy = {
  filmTags: { id: string; name: string }[];
  blogCategories: { id: string; name: string }[];
};

export async function readCmsRelease() {
  const file = process.env.CMS_BLOG_RELEASE_SNAPSHOT;
  if (!file)
    return {
      preview: undefined,
      blogs: [],
      articles: [],
      taxonomy: undefined,
      render: (): string => '',
      assetPath: (): string => {
        throw new Error('missing_release');
      },
    };
  const {
    preview,
    blogs,
    articles = [],
    assets,
    taxonomy,
  } = JSON.parse(await readFile(file, 'utf8')) as {
    preview?: NonNullable<Entry['english']> & { publishedAt?: string };
    blogs: Entry[];
    articles?: import('./released-cms-articles').ArticleEntry[];
    assets: { id: string; extension: string; display?: string }[];
    taxonomy?: ReleaseTaxonomy;
  };
  const files = new Map(
    assets.map((asset) => [asset.id, `/__cms-media/${asset.id}.${asset.extension}`]),
  );
  function assetPath(id: unknown) {
    const path = typeof id === 'string' ? files.get(id) : undefined;
    if (!path) throw new Error('missing_blog_release_asset');
    return path;
  }
  const display = new Map<string, string>();
  for (const asset of assets) {
    if (asset.display) display.set(asset.id, `/__cms-media/${asset.id}.${asset.display}.webp`);
  }
  const render = createBodyRenderer(assetPath, display);
  return { blogs, articles, render, assetPath, taxonomy, preview };
}
export async function releasedCmsBlogs() {
  const { blogs, render, taxonomy } = await readCmsRelease();
  const sourceBlogs = taxonomy ? [] : (await legacyWordPressContent()).blogs;
  const categories = new Map(
    taxonomy ? taxonomy.blogCategories.map(({ id, name }) => [id, name] as const)
      : sourceBlogs.flatMap((post) => post.categories.map((tag) => [String(tag.term_id), tag.name] as const)),
  );
  const films = new Map(
    taxonomy ? taxonomy.filmTags.map(({ id, name }) => [id, name] as const)
      : sourceBlogs.flatMap((post) =>
      Array.isArray(post.film_tags)
        ? post.film_tags.map((tag) => [String(tag.term_id), tag.name] as const)
        : [],
    ),
  );
  const seen = new Set<number>();
  for (const blog of blogs) {
    if (!blog.legacy) continue;
    const source = sourceBlogs.find((post) => post.id === blog.legacy?.id);
    if (
      (!taxonomy && (!source || decodeURIComponent(source.name) !== blog.legacy.slug ||
        source.published !== blog.legacy.publishedAt)) ||
      blog.publishedAt !== blog.legacy.publishedAt ||
      seen.has(source.id)
    )
      throw new Error('invalid_legacy_blog_release');
    seen.add(source.id);
  }
  return blogs.map(({ content, publishedAt, legacy, imported }) => ({
    legacySourceId: imported?.sourceId ?? legacy?.id,
    id: `cms:${content.slug}`,
    name: content.slug,
    cmsSlug: content.slug,
    published: publishedAt,
    thumbnail: false as const,
    categories: content.categoryId
      ? [{ name: categories.get(content.categoryId) ?? content.categoryId }]
      : [],
    film_tags: content.filmTagIds.map((id) => ({ name: films.get(id) ?? id })),
    isWorkshopReport: content.isWorkshopReport,
    slug: content.slug,
    content: render(content.body.doc),
    title: content.title,
    publishedAt,
    isRecommended: content.isRecommended,
  }));
}
