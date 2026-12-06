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
