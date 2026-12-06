// Decode each segment once: encoded slashes must never alias a different path.
export function legacyMediaPath(path: string): string | null {
  if (!path.startsWith('/wp/wp-content/uploads/')) return null;
  try {
    const segments = path.split('/').map(decodeURIComponent);
    if (
      segments
        .slice(1)
        .some(
          (part) =>
            !part ||
            part === '.' ||
            part === '..' ||
            /[/\\\u0000-\u001f\u007f]/u.test(part),
        )
    )
      return null;
    return segments.join('/');
  } catch {
    return null;
  }
}
