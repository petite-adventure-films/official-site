// The caller supplies observed old URLs, never a guessed page-count range.
// This plan is not activated until the year archives and their links are verified.
export function planNumberedListRedirects(paths, listingRoots) {
  if (!Array.isArray(paths) || !Array.isArray(listingRoots)) throw Error('invalid_route_inventory');
  const rootSet = new Set(listingRoots);
  const validRoot = (value) =>
    typeof value === 'string' &&
    /^\/(?:news|blog(?:\/[^/]+|\/tag\/[^/]+)?)\/$/.test(value) &&
    !/[?#\\\s]/u.test(value) &&
    !value.split('/').some((part) => {
      let decoded;
      try {
        decoded = decodeURIComponent(part);
      } catch {
        return true;
      }
      return decoded === '.' || decoded === '..' || /[/\\?#\s]/u.test(decoded);
    });
  if (rootSet.size !== listingRoots.length || listingRoots.some((root) => !validRoot(root)))
    throw Error('invalid_listing_roots');
  const fromSet = new Set();
  const redirects = paths.map((from) => {
    if (typeof from !== 'string' || fromSet.has(from))
      throw Error('duplicate_or_invalid_old_route');
    fromSet.add(from);
    const match = from.match(/^(.*\/)page\/([1-9]\d*)\/$/);
    if (!match || !Number.isSafeInteger(Number(match[2])) || !rootSet.has(match[1]))
      throw Error('unrecognized_numbered_route');
    return { from, to: match[1], status: 301 };
  });
  if (redirects.some(({ to }) => fromSet.has(to))) throw Error('redirect_chain');
  return redirects.sort((a, b) => a.from.localeCompare(b.from, 'en'));
}

// Run against the complete proposed static output, before adding any redirects.
export function verifyNumberedListTargets(redirects, pages) {
  const byPath = new Map(pages.map((page) => [page.path, page]));
  if (byPath.size !== pages.length) throw Error('duplicate_output_route');
  for (const { from, to, status } of redirects) {
    if (status !== 301 || byPath.has(from)) throw Error('redirect_source_reserved');
    const target = byPath.get(to);
    if (
      !target ||
      !Array.isArray(target.yearArchivePaths) ||
      !target.yearArchivePaths.length ||
      target.yearArchivePaths.some(
        (path) =>
          !path.startsWith(to + 'archive/') ||
          !/^\d{4}\/$/.test(path.slice((to + 'archive/').length)) ||
          !byPath.has(path),
      )
    )
      throw Error('year_archive_target_not_ready');
  }
  return redirects;
}
