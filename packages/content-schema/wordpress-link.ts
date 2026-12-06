/** Only the original main-site permalink form; query/fragment semantics stay untouched. */
export function wordpressLinkPath(value: string): string | null {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) ||
        !['petiteadventurefilms.com', 'www.petiteadventurefilms.com'].includes(url.hostname) ||
        url.username || url.password || url.port || url.search || url.hash || /[\s\\]/u.test(value)) return null;
    return decodeURI(url.pathname);
  } catch { return null; }
}

export function cmsWordpressLink(value: string): string | null {
  return wordpressLinkPath(value) ? `/api/wordpress-links/open?url=${encodeURIComponent(value)}` : null;
}
