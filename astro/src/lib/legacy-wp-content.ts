export async function legacyWordPressContent() {
  if (process.env.PAF_CMS_ONLY === '1') {
    if (!process.env.CMS_RELEASE_SNAPSHOT || !process.env.CMS_BLOG_RELEASE_SNAPSHOT)
      throw new Error('missing_cms_only_release_snapshot');
    return { blogs: [], news: [], events: [], media: [], channels: [] };
  }
  return (await import('../../data/wordpress-export.json', { with: { type: 'json' } })).default.content;
}
