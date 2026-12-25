import type { Blog } from '@/types/blog';

export type Translation = {
  id: number;
  title: string;
  content: string;
  status: 'draft' | 'published';
};

export function englishPosts(sources: Blog[], translations: Translation[]): Blog[] {
  const published = new Map(
    translations.filter((t) => t.status === 'published').map((t) => [String(t.id), t]),
  );
  return sources.flatMap((source) => {
    const translation = published.get(String(source.id));
    if (!translation || !translation.title.trim() || !translation.content.trim()) return [];
    return [
      {
        ...source,
        title: translation.title,
        content: translation.content,
        categories: [],
        film_tags: false as const,
      },
    ];
  });
}

export function languageLinks(pathname: string, paths: ReadonlySet<string>) {
  const english = pathname === '/en' || pathname.startsWith('/en/');
  const base = english ? pathname.slice(3) : pathname;
  const normalized = base.endsWith('/') ? base : base + '/';
  let ja: string;
  try {
    ja = decodeURI(normalized);
  } catch {
    return { english, pair: undefined, target: english ? '/' : '/en/', currentPath: normalized };
  }
  const pair = pairFor(ja, paths);
  const target = english ? (pair?.ja ?? '/') : (pair?.en ?? '/en/');
  return { english, pair, target, currentPath: ja };
}

export function pairFor(ja: string, paths: ReadonlySet<string>) {
  return paths.has(ja) ? { ja, en: '/en' + ja } : undefined;
}
