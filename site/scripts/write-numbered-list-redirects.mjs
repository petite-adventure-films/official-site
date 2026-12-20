import { readFile, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import {
  planNumberedListRedirects,
  verifyNumberedListTargets,
} from './numbered-list-redirects.mjs';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
export async function writeNumberedListRedirects(directory) {
  const ledger = JSON.parse(
    await readFile(new URL('../data/numbered-list-routes.json', import.meta.url), 'utf8'),
  );
  const plan = planNumberedListRedirects(ledger.paths, ledger.listingRoots),
    pages = [];
  const aliases = JSON.parse(
    await readFile(new URL('../data/legacy-page-routes.json', import.meta.url), 'utf8'),
  ).redirects;
  for (const { from, to, status } of aliases) {
    if (status !== 301 || !/^\/films\/\d+\/$/.test(from) ||
        !/^\/films\/[a-z0-9-]+\/$/.test(to) || from === to ||
        plan.some(route => route.from === from)) throw Error('invalid_legacy_page_redirect');
    await stat(join(directory, to, 'index.html'));
    plan.push({ from, to, status });
  }
  for (const path of ledger.listingRoots) {
    const html = await readFile(join(directory, decodeURIComponent(path), 'index.html'), 'utf8');
    const doc = new JSDOM(html).window.document;
    const yearArchivePaths = [...doc.querySelectorAll('a[href]')]
      .map((a) => decodeURI(a.getAttribute('href')))
      .filter((p) => p.startsWith(path + 'archive/'));
    pages.push({ path, yearArchivePaths });
    for (const year of new Set(yearArchivePaths)) {
      await stat(join(directory, decodeURIComponent(year), 'index.html'));
      pages.push({ path: year });
    }
  }
  for (const { from } of plan) {
    const exists = await stat(join(directory, decodeURIComponent(from), 'index.html')).then(
      () => true,
      (e) => {
        if (e.code !== 'ENOENT') throw e;
        return false;
      },
    );
    if (exists) throw Error('redirect_source_reserved');
  }
  verifyNumberedListTargets(plan.filter(route => ledger.paths.includes(route.from)), pages);
  await writeFile(
    join(directory, '_redirects'),
    plan.map(({ from, to }) => `${encodeURI(from)} ${encodeURI(to)} 301\n`).join(''),
    { flag: 'wx' },
  );
  return plan.length;
}
export function numberedListRedirects() {
  return {
    name: 'paf-numbered-list-redirects',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        await writeNumberedListRedirects(fileURLToPath(dir));
      },
    },
  };
}
