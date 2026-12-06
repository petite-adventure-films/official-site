import { publicationPath } from './publication-urls';
import { slugIssue } from '../../src/features/content/slug';
import type { Row } from './wordpress-import';
export function wordpressRoutePlan(row: Row) {
  const source = row.source as Row['source'] & {
    path?: string | null;
    anchor?: string | null;
  };
  if (row.source.status !== 'publish') return null;
  if (row.type === 'news') {
    if (source.path !== null || source.anchor !== `news-${row.legacyId}`)
      throw Error('invalid_imported_route');
    return { oldSlug: null, anchor: source.anchor };
  }
  let oldSlug: string;
  if (row.type === 'blog') {
    if (typeof source.path !== 'string' || !/^\/[^/]+\/$/.test(source.path))
      throw Error('invalid_imported_route');
    const slug = decodeURIComponent(source.path.slice(1, -1));
    if (slugIssue(slug) || slug !== row.candidate.slug)
      throw Error('invalid_imported_route');
    oldSlug = `local-blog/${slug}`;
  } else {
    const prefix = {
      event: '',
      pressCoverage: 'cms-media/',
      video: 'cms-channel/',
    }[row.type];
    oldSlug = prefix + row.legacyId;
  }
  if (publicationPath(oldSlug) !== source.path)
    throw Error('invalid_imported_route');
  return { oldSlug, anchor: null };
}
