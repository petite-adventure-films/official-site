import { BLOG_CATEGORIES, WORKSHOP_REPORT_ARCHIVE } from '@/constants/blog';
import {
  getAllBlogPosts,
  filterBlogByCategory,
  filterRecommendedBlog,
  filterWorkshopReportBlog,
} from './blog-data';
export async function blogArchiveGroups() {
  const posts = await getAllBlogPosts();
  return [
    { base: 'blog', title: 'BLOG', posts, category: '', tab: 'all' as const },
    {
      base: 'blog/recommended',
      title: 'おすすめ記事',
      posts: filterRecommendedBlog(posts),
      category: '',
      tab: 'recommended' as const,
    },
    ...BLOG_CATEGORIES.map((category) => ({
      base: `blog/${category}`,
      title: category,
      category,
      posts: filterBlogByCategory(posts, category),
      tab: undefined,
    })),
    {
      base: `blog/tag/${WORKSHOP_REPORT_ARCHIVE.slug}`,
      title: WORKSHOP_REPORT_ARCHIVE.name,
      category: '',
      posts: filterWorkshopReportBlog(posts),
      tab: undefined,
    },
  ];
}
