import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditInternalLinks } from './audit-wordpress-internal-links.mjs';

const report = (hrefs) => ({ rows: [
  { legacyId: 1, source: { path: '/public/', status: 'publish' }, candidate: { body: hrefs.map(href => ({ href })) } },
  { legacyId: 2, source: { path: '/private/', status: 'private' }, candidate: null },
] });

test('checks actual output and registered redirects without treating slash variants or anchors as verified', () => {
  const result = auditInternalLinks(report([
    'https://petiteadventurefilms.com/old/', 'https://www.petiteadventurefilms.com/old',
    '/new/#missing', '/?p=123', '/missing/', '/private/', 'https://other.example/new/',
  ]), ['/new/', '/'], [{ from: '/old/', to: '/new/' }]);
  assert.deepEqual(result.counts.publish, { generated: 1, 'slash-variant-unverified': 1,
    'fragment-unverified': 1, 'wordpress-query': 1, unresolved: 1, 'nonpublic-target': 1 });
});

test('a redirect to absent output is not success; Japanese URL encoding is equivalent', () => {
  const result = auditInternalLinks(report(['/gone/', '/%E6%97%A5%E6%9C%AC/']), ['/日本/'], [{ from: '/gone/', to: '/absent/' }]);
  assert.deepEqual(result.counts.publish, { unresolved: 1, generated: 1 });
});

test('conflicting redirects fail instead of silently replacing a destination', () => {
  assert.throws(() => auditInternalLinks(report([]), [], [
    { from: '/a/', to: '/b/' }, { from: '/a/', to: '/c/' },
  ]), /conflicting_redirect/);
});
