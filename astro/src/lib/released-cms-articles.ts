import type { ArticleDraft, ArticleType } from '../../../cms/src/features/articles/draft';
import { readCmsRelease } from './released-cms-blogs';
import { legacyWordPressContent } from './legacy-wp-content';
export type ArticleEntry = {
  imported?: import('../../../packages/content-schema/types/cms-events').ImportedRoute;
  type: ArticleType;
  path: string;
  publishedAt: string;
  content: ArticleDraft;
};
// An untouched editor serializes a blank paragraph. Keep non-text content such as images.
function articleText(html: string) {
  return html.replace(/<p>(?:\s|<br>)*<\/p>/g, '').trim() ? html : '';
}

export async function releasedCmsArticles(type: ArticleType) {
  const { articles, render, assetPath, taxonomy } = await readCmsRelease();
  const filmNames = new Map(taxonomy?.filmTags.map(({ id, name }) => [id, name]));
  if (!taxonomy) {
    const { media, channels, events } = await legacyWordPressContent();
    for (const item of [...media, ...channels, ...events]) {
      if (Array.isArray(item.film_tags))
        for (const tag of item.film_tags) filmNames.set(String(tag.term_id), tag.name);
    }
  }
  return articles
    .filter((article) => article.type === type)
    .sort(
      (a, b) =>
        b.publishedAt.localeCompare(a.publishedAt) ||
        (a.path.split('#cms-').at(-1) ?? '').localeCompare(b.path.split('#cms-').at(-1) ?? ''),
    )
    .map(({ content, path, publishedAt, imported }) => ({
      legacySourceId: imported?.sourceId,
      legacyAnchor: imported?.anchor ?? undefined,
      id: type === 'news' ? path.split('#cms-')[1] : (content.slug ?? ''),
      title: content.title,
      content: render(content.body.doc),
      published: publishedAt,
      cmsPath: path,
      cmsMarker: Buffer.from(path).toString('hex'),
      film_tags: content.filmTagIds.map((id) => ({ name: filmNames.get(id) ?? id })),
      media_name: content.sourceName ?? '',
      media_volume: content.sourceIssue ?? '',
      media_contents: content.coverageLabel ?? '',
      media_video: content.youtubeId ?? '',
      media_pdf_url: content.attachmentAssetIds?.[0]
        ? assetPath(content.attachmentAssetIds[0])
        : false,
      cmsPdfUrls: (content.attachmentAssetIds ?? []).map(assetPath),
      article_title: content.articleHeadline ?? '',
      article_subtitle: content.articleSubheadline ?? '',
      article_contents: content.articleBody ? articleText(render(content.articleBody.doc)) : '',
      youtube_id: content.youtubeId ?? '',
      created_year: content.productionYear ?? '',
      created_country: content.productionCountry ?? '',
      running_time: content.duration ?? '',
    }));
}
