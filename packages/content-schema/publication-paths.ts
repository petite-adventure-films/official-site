export const NEWS_PER_PAGE = 10;
export function newsArticlePath(id: string, index = 0) {
  const page = Math.floor(index / NEWS_PER_PAGE) + 1;
  return `${page === 1 ? '/news/' : `/news/page/${page}/`}#cms-${encodeURIComponent(id)}`;
}

export function newsArchivePath(id: string, publishedAt: string) {
  const match = /^(\d{4})[-/]\d{2}[-/]\d{2}(?:$|T)/.exec(publishedAt);
  if (!match) throw Error('invalid_news_archive_date');
  return `/news/archive/${match[1]}/#cms-${encodeURIComponent(id)}`;
}
