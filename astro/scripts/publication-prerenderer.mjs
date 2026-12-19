import { readFileSync, writeFileSync } from 'node:fs';

function pathnameFor(path) {
  const url = new URL(path, 'https://publication.invalid');
  if (url.origin !== 'https://publication.invalid' || url.search || url.hash)
    throw new Error('invalid_prerender_path');
  const pathname = url.pathname;
  if (pathname === '/404' || pathname === '/404/') return '/404.html';
  return pathname.endsWith('/') || /\.[a-z]+$/i.test(pathname) ? pathname : pathname + '/';
}

export function publicationPrerenderer(file, site, sitemapPages) {
  const { previous } = JSON.parse(readFileSync(file, 'utf8'));
  const listPages = new Set(['/', '/blog/', '/blog/recommended/', '/workshop/', '/news/', '/events/', '/media/', '/channel/']);
  const paths = new Map();
  const selected = new Set();
  const rendered = new Set();
  return {
    name: 'paf:publication-prerenderer',
    hooks: {
      'astro:build:start': ({ setPrerenderer }) => setPrerenderer(defaultRenderer => ({
        ...defaultRenderer,
        name: 'paf:publication-selected-render',
        async getStaticPaths() {
          const result = await defaultRenderer.getStaticPaths();
          const allPaths = Array.isArray(result) ? result : result.paths;
          for (const entry of allPaths) {
            const pathname = pathnameFor(entry.pathname);
            if (paths.has(pathname)) throw Error('duplicate_publication_route');
            const kind = entry.route.type;
            if (previous && kind === 'page' && pathname !== '/404.html')
              sitemapPages.push(new URL(pathname, site).href);
            let key = String(entry.cacheKey ?? '');
            if (listPages.has(pathname)) {
              // Astro's default renderer initializes its app in setup before this hook.
              const page = await defaultRenderer.app.getComponentByRoute(entry.route);
              key = await page.getPublicationKey();
              if (typeof key !== 'string' || !key) throw Error('missing_publication_route_key');
            }
            paths.set(pathname, key);
            if (!previous || !Object.hasOwn(previous, pathname) || previous[pathname] !== key)
              selected.add(pathname);
          }
          const filtered = allPaths.filter(entry => selected.has(pathnameFor(entry.pathname)));
          return Array.isArray(result) ? filtered : { ...result, paths: filtered };
        },
        async render(request, options) {
          const pathname = pathnameFor(new URL(request.url).pathname);
          if (!selected.has(pathname) || rendered.has(pathname)) throw Error('unexpected_publication_render');
          rendered.add(pathname);
          return defaultRenderer.render(request, options);
        },
      })),
      'astro:build:done': () => {
        if (rendered.size !== selected.size) throw Error('incomplete_publication_render');
        writeFileSync(file, JSON.stringify({
          routes: Object.fromEntries(paths),
          rendered: [...rendered].sort(),
          removed: Object.keys(previous ?? {}).filter(pathname => !paths.has(pathname)).sort(),
        }), { mode: 0o600 });
      },
    },
  };
}
