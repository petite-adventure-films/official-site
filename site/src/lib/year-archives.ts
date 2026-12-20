export function publicationYear(value: string): number {
  const match = /^(\d{4})[/-]\d{2}[/-]\d{2}(?:$|T)/.exec(value);
  if (!match) throw Error('invalid_archive_date');
  return Number(match[1]);
}
export function archiveYears(posts: { published: string }[]): number[] {
  return [...new Set(posts.map((post) => publicationYear(post.published)))].sort((a, b) => b - a);
}
