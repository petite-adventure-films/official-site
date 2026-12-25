import { englishPosts, languageLinks } from './routes';

// Keep the review corpus out of normal releases, including incremental CMS builds.
export const review = process.env.PAF_EN_REVIEW === '1' && !process.env.PAF_PUBLICATION_PLAN;
async function loadReview() {
  const { getAllBlogPosts } = await import('@/lib/blog-data');
  const { default: samples } = await import('./review-blog.json');
  return englishPosts(
    await getAllBlogPosts(),
    samples.map((s) => ({ ...s, status: 'published' })),
  );
}

export const posts = review ? await loadReview() : [];
export const paths = new Set(
  review ? ['/', '/blog/', ...posts.map((p) => '/' + p.name + '/')] : [],
);
export const linksFor = (pathname: string) => languageLinks(pathname, paths);
