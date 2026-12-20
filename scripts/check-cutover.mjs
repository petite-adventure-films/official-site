import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const origin = 'https://www.petiteadventurefilms.com';
const preview = /https?:\/\/[a-z0-9-]+\.petiteadventurefilms2\.workers\.dev\b/i;
const required = [
  '/',
  '/contact/',
  '/contact/thanks/',
  '/pafshop/',
  '/pafshop/cart/',
  '/pafshop/thanks/',
  '/pafshop/cancel/',
  '/pafshop/error/',
  '/blog/',
  '/news/',
  '/events/',
  '/media/',
  '/films/',
];

export function checkCutover(root) {
  const files = new Set(
    readdirSync(root, { recursive: true }).map((name) =>
      name.split(sep).join('/'),
    ),
  );
  const errors = [];
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const present = (path) => {
    try {
      return files.has(decodeURIComponent(path.slice(1)) + 'index.html');
    } catch {
      return false;
    }
  };
  for (const path of required)
    if (!present(path)) errors.push('Missing page: ' + path);
  const apiPaths = [
    '/api/contact',
    '/api/stripe/checkout',
    '/stripe/notify_payment_succeeded.php',
  ];
  for (const path of apiPaths) {
    const name = path.slice(1);
    if (
      [name, name + '.html', name + '/index.html'].some((file) =>
        files.has(file),
      )
    )
      errors.push('API shadowed by static output: ' + path);
  }
  const listed = new Set();
  const excluded = new Set();
  let pages = 0;
  for (const file of files) {
    if (!file.endsWith('.html') && !/^sitemap.*\.xml$/.test(file)) continue;
    const source = read(file);
    if (preview.test(source)) errors.push('Preview reference: ' + file);
    if (file.endsWith('.xml')) {
      const urls = [...source.matchAll(/<loc>(.*?)<\/loc>/g)];
      if (!urls.length || urls.some(([, url]) => !url.startsWith(origin + '/')))
        errors.push('Invalid sitemap origin or empty sitemap: ' + file);
      for (const [, url] of urls) {
        try {
          const path = decodeURIComponent(new URL(url).pathname.slice(1));
          listed.add(path.endsWith('/') || !path ? path + 'index.html' : path);
        } catch {
          errors.push('Invalid sitemap URL: ' + file);
        }
      }
      continue;
    }
    pages++;
    const head = source.split(/<\/head>/i, 1)[0];
    for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
      if (
        /\sname=["']robots["']/i.test(tag) &&
        /\scontent=["'][^"']*\bnoindex\b/i.test(tag)
      )
        excluded.add(file);
    }
    if (file === '404.html') continue;
    const canonical = source.match(/<link\b[^>]*\brel="canonical"[^>]*>/i)?.[0];
    if (!canonical?.includes('href="' + origin + '/'))
      errors.push('Check canonical: ' + file);
  }
  for (const file of excluded)
    if (listed.has(file)) errors.push('Noindex page in sitemap: ' + file);
  for (const file of ['sitemap-index.xml', 'sitemap-0.xml', '_redirects'])
    if (!files.has(file)) errors.push('Missing file: ' + file);
  const routes = new Map();
  if (files.has('_redirects')) {
    for (const line of read('_redirects').split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const [from, to, status, extra] = line.trim().split(/\s+/);
      if (
        extra ||
        status !== '301' ||
        !/^\/[^/]/.test(from) ||
        !/^\/[^/].*\/$/.test(to) ||
        routes.has(from)
      ) {
        errors.push('Check redirect: ' + from);
        continue;
      }
      if (apiPaths.includes(from.replace(/\/$/, '')))
        errors.push('API redirect: ' + from);
      routes.set(from, to);
    }
  }
  for (const [from, to] of routes)
    if (routes.has(to) || !present(to))
      errors.push('Indirect or missing destination: ' + from);
  for (const from of ['/blog/page/1/', '/news/page/1/', '/films/13599/'])
    if (!routes.has(from)) errors.push('Missing redirect: ' + from);
  return { pages, redirects: routes.size, errors };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { pages, redirects, errors } = checkCutover(process.argv[2]);
  const counts = {};
  for (const error of errors) {
    const kind = error.split(':')[0];
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  console.log({ pages, redirects, counts, examples: errors.slice(0, 5) });
  if (errors.length) process.exitCode = 1;
}
