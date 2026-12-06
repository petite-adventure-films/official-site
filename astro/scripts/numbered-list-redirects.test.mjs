import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planNumberedListRedirects,
  verifyNumberedListTargets,
} from './numbered-list-redirects.mjs';
test('preserves each observed listing classification in a one-hop 301', () => {
  const roots = [
    '/news/',
    '/blog/',
    '/blog/recommended/',
    '/blog/制作日誌/',
    '/blog/tag/映像ワークショップレポート/',
  ];
  const plan = planNumberedListRedirects(
    roots.map((root) => root + 'page/5/'),
    roots,
  );
  for (const root of roots)
    assert.deepEqual(
      plan.find((r) => r.to === root),
      { from: root + 'page/5/', to: root, status: 301 },
    );
  assert.equal(planNumberedListRedirects(['/news/page/1/'], ['/news/'])[0].to, '/news/');
});
test('rejects unobserved roots, malformed numbers, duplicate sources and unsafe paths', () => {
  for (const paths of [
    ['/news/page/0/'],
    ['/news/page/01/'],
    ['/news/page/9007199254740992/'],
    ['/other/page/2/'],
    ['/news/page/2/?x=1'],
    ['/news/page/2/', '/news/page/2/'],
  ])
    assert.throws(() => planNumberedListRedirects(paths, ['/news/']));
  for (const root of ['/blog/%2e%2e/', '/blog/a%2fb/', '/blog/%ZZ/'])
    assert.throws(() => planNumberedListRedirects([], [root]));
});
test('blocks activation until sources are free and year archives are reachable', () => {
  const plan = planNumberedListRedirects(['/news/page/2/'], ['/news/']);
  const pages = [
    { path: '/news/', yearArchivePaths: ['/news/archive/2026/'] },
    { path: '/news/archive/2026/' },
  ];
  assert.equal(verifyNumberedListTargets(plan, pages), plan);
  for (const invalid of [
    [],
    pages.slice(0, 1),
    [...pages, { path: '/news/page/2/' }],
    [
      { path: '/news/', yearArchivePaths: ['/blog/archive/2026/'] },
      { path: '/blog/archive/2026/' },
    ],
  ])
    assert.throws(() => verifyNumberedListTargets(plan, invalid));
});

test('writes observed film redirects only when the target exists and the source is unoccupied', async () => {
  const { mkdtemp, mkdir, readFile, writeFile, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { writeNumberedListRedirects } = await import('./write-numbered-list-redirects.mjs');
  const ledger = JSON.parse(await readFile(new URL('../data/numbered-list-routes.json', import.meta.url), 'utf8'));
  const directory = await mkdtemp(join(tmpdir(), 'paf-old-film-route-'));
  const page = async (path, html = '') => {
    await mkdir(join(directory, path), { recursive: true });
    await writeFile(join(directory, path, 'index.html'), html);
  };
  try {
    for (const root of ledger.listingRoots) {
      await page(root, `<a href="${root}archive/2026/">2026</a>`);
      await page(root + 'archive/2026/');
    }
    await assert.rejects(writeNumberedListRedirects(directory), /ENOENT/);
    await page('/films/atarashikimura/');
    await page('/films/13599/');
    await assert.rejects(writeNumberedListRedirects(directory), /redirect_source_reserved/);
    await rm(join(directory, 'films/13599'), { recursive: true });
    await writeNumberedListRedirects(directory);
    assert.match(await readFile(join(directory, '_redirects'), 'utf8'), /^\/films\/13599\/ \/films\/atarashikimura\/ 301$/m);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
