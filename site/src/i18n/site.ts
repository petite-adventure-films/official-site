import { pageFor } from './page';
import { englishPosts } from './routes';

// Keep the review corpus out of normal releases, including incremental CMS builds.
const localRelease =
  process.env.CMS_LOCAL_ENGLISH === '1' && !!process.env.CMS_BLOG_RELEASE_SNAPSHOT;
const review =
  !localRelease && process.env.PAF_EN_REVIEW === '1' && !process.env.PAF_PUBLICATION_PLAN;
const fixedPaths = new Set(review || localRelease ? ['/', '/blog/'] : []);
async function loadReview() {
  const { getAllBlogPosts, decodeWordPressSlug } = await import('@/lib/blog-data');
  const { reviewSamples } = await import('./review-blog');
  return englishPosts(await getAllBlogPosts(), reviewSamples(fixedPaths)).map((post) => ({
    ...post,
    name: decodeWordPressSlug(post.name),
  }));
}

async function localPosts() {
  const { readCmsRelease } = await import('@/lib/released-cms-blogs');
  const { blogs, preview, render } = await readCmsRelease();
  const entries = preview
    ? [
        {
          name: 'cms-preview',
          text: preview,
          published: preview.publishedAt ?? new Date().toISOString(),
        },
      ]
    : blogs.flatMap((blog) =>
        blog.english
          ? [{ name: blog.content.slug, text: blog.english, published: blog.publishedAt }]
          : [],
      );
  return entries
    .map(({ name, text, published }) => ({
      id: 'cms:' + name,
      name,
      title: text.title,
      content: render(text.body.doc),
      published,
      thumbnail: false as const,
      categories: [],
      film_tags: false as const,
      isRecommended: false,
      isWorkshopReport: false,
    }))
    .sort((a, b) => b.published.localeCompare(a.published));
}
export const posts = localRelease ? await localPosts() : review ? await loadReview() : [];
export const paths: ReadonlySet<string> = new Set([
  ...fixedPaths,
  ...posts.map((p) => '/' + p.name + '/'),
]);
export const page = (url: URL) => pageFor(url.pathname, paths);
