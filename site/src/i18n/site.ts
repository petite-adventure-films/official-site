import { pageFor } from './page';
import { englishPosts } from './routes';

// Keep the review corpus out of normal releases, including incremental CMS builds.
const review = process.env.PAF_EN_REVIEW === '1' && !process.env.PAF_PUBLICATION_PLAN;
const fixedPaths = new Set(review ? ['/', '/blog/'] : []);
async function loadReview() {
  const { getAllBlogPosts, decodeWordPressSlug } = await import('@/lib/blog-data');
  const { reviewSamples } = await import('./review-blog');
  return englishPosts(await getAllBlogPosts(), reviewSamples(fixedPaths)).map((post) => ({
    ...post,
    name: decodeWordPressSlug(post.name),
  }));
}

export const posts = review ? await loadReview() : [];
export const paths: ReadonlySet<string> = new Set([
  ...fixedPaths,
  ...posts.map((p) => '/' + p.name + '/'),
]);
export const page = (url: URL) => pageFor(url.pathname, paths);
