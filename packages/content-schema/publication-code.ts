// Allow only Vite's hashed JS and CSS names. No source maps, uploads or HTML.
const generated = /^_astro\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,180}\.[A-Za-z0-9_-]{8}\.(js|css)$/;
export const maxCodeBytes = 2 * 1024 * 1024;

export function publicationCode(path: string) {
  const match = generated.exec(path);
  if (!match || path.includes('..')) return null;
  return {
    key: 'publication-code/v1/' + path,
    mime: match[1] === 'css' ? 'text/css' : 'text/javascript',
  };
}
