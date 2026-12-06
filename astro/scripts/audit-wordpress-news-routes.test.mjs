import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchNewsPage } from './audit-wordpress-news-routes.mjs';
const records = [{ id: 123, title: 'Title &amp; detail', content: '<p>Text <strong>body</strong></p>', published: '2020/01/01' }];
const page = '<main><ul><li><h3>Title &amp; detail</h3><div><p>Text <strong>body</strong></p></div><time>2020/01/01</time></li></ul></main>';
test('matches rendered text without inventing anchors absent from the old page', () => {
  assert.deepEqual(matchNewsPage(page, records), [{ sourceId: 123, position: 1, observedAnchor: null }]);
});
test('rejects missing articles and changed title, body or date', () => {
  for (const changed of [page.replace('<h3>','<h4>').replace('</h3>','</h4>'), page.replace('Title','Other'), page.replace('body','different'), page.replace('2020/01/01','2021/01/01')]) assert.throws(() => matchNewsPage(changed, records));
});
