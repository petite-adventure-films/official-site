import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkCutover } from './check-cutover.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'paf-site-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = 'https://www.petiteadventurefilms.com/';
  for (const path of [
    '',
    'contact/',
    'contact/thanks/',
    'pafshop/',
    'pafshop/cart/',
    'pafshop/thanks/',
    'pafshop/cancel/',
    'pafshop/error/',
    'blog/',
    'news/',
    'events/',
    'media/',
    'films/',
    'blog/制作日誌/',
  ]) {
    mkdirSync(join(root, path), { recursive: true });
    writeFileSync(
      join(root, path, 'index.html'),
      '<link rel="canonical" href="' + origin + path + '">',
    );
  }
  for (const name of ['index', '0'])
    writeFileSync(
      join(root, 'sitemap-' + name + '.xml'),
      '<loc>' + origin + '</loc>',
    );
  writeFileSync(
    join(root, '_redirects'),
    '/blog/page/1/ /blog/ 301\n/news/page/1/ /news/ 301\n/films/13599/ /films/ 301\n/old/ /blog/' +
      encodeURIComponent('制作日誌') +
      '/ 301\n',
  );
  return root;
}

test('allows encoded Japanese destinations', (t) => {
  assert.deepEqual(checkCutover(fixture(t)), {
    pages: 14,
    redirects: 4,
    errors: [],
  });
});
test('detects preview links, absent checkout and wrong sitemap', (t) => {
  const root = fixture(t);
  writeFileSync(
    join(root, 'index.html'),
    '<link rel="canonical" href="https://paf-site-migration.petiteadventurefilms2.workers.dev/">',
  );
  rmSync(join(root, 'pafshop/cart/index.html'));
  writeFileSync(join(root, 'sitemap-0.xml'), '<loc>https://example.org/</loc>');
  const errors = checkCutover(root).errors;
  assert.ok(errors.includes('Preview reference: index.html'));
  assert.ok(errors.includes('Check canonical: index.html'));
  assert.ok(errors.includes('Missing page: /pafshop/cart/'));
  assert.ok(
    errors.includes('Invalid sitemap origin or empty sitemap: sitemap-0.xml'),
  );
});
test('rejects chains, broken targets, duplicates, temporary redirects and missing routes', (t) => {
  const root = fixture(t);
  writeFileSync(
    join(root, '_redirects'),
    '/a/ /b/ 301\n/b/ /missing/ 301\n/a/ /news/ 301\n/c/ /news/ 302',
  );
  const errors = checkCutover(root).errors;
  for (const from of ['/a/', '/b/'])
    assert.ok(errors.includes('Indirect or missing destination: ' + from));
  for (const from of ['/a/', '/c/'])
    assert.ok(errors.includes('Check redirect: ' + from));
  assert.ok(errors.includes('Missing redirect: /films/13599/'));
});

test('flags a missing checkout error page and static forms or webhook paths', (t) => {
  const root = fixture(t);
  rmSync(join(root, 'pafshop/error/index.html'));
  mkdirSync(join(root, 'api'));
  writeFileSync(join(root, 'api/contact.html'), '');
  mkdirSync(join(root, 'stripe'));
  writeFileSync(join(root, 'stripe/notify_payment_succeeded.php'), '');
  appendFileSync(
    join(root, '_redirects'),
    '/api/stripe/checkout /pafshop/ 301\n/bad/ /%FF/ 301\n',
  );
  const { errors } = checkCutover(root);
  assert.ok(errors.includes('Missing page: /pafshop/error/'));
  assert.ok(errors.includes('API shadowed by static output: /api/contact'));
  assert.ok(
    errors.includes(
      'API shadowed by static output: /stripe/notify_payment_succeeded.php',
    ),
  );
  assert.ok(errors.includes('API redirect: /api/stripe/checkout'));
  assert.ok(errors.includes('Indirect or missing destination: /bad/'));
});
test('checks noindex against sitemap entries independent of traversal order', (t) => {
  const root = fixture(t);
  appendFileSync(
    join(root, 'contact/thanks/index.html'),
    '<meta name="robots" content="noindex, nofollow">',
  );
  appendFileSync(
    join(root, 'blog/制作日誌/index.html'),
    '<meta content="NOINDEX,follow" name="robots">',
  );
  assert.deepEqual(checkCutover(root).errors, []);
  appendFileSync(
    join(root, 'sitemap-0.xml'),
    '<loc>https://www.petiteadventurefilms.com/blog/' +
      encodeURIComponent('制作日誌') +
      '/</loc>',
  );
  assert.deepEqual(checkCutover(root).errors, [
    'Noindex page in sitemap: blog/制作日誌/index.html',
  ]);
});
