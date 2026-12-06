import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyPublicationDelta } from './apply-publication-delta.mjs';
import { manifestReleaseHash } from './staging-manifest.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const contentId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const priorOperation = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const operationId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const oldPath = '/old-title/';
const newPath = '/new-title/';
const dates = '2026-12-07T00:00:00Z';
const blog = title => ({ title, body: { doc: { type: 'doc', content: [] } } });
const snapshot = { schemaVersion: 'cms-events/v1', events: [], filmTags: [], eventTags: [] };
const inputs = () => {
  const previous = {
    delivery: { operationId: priorOperation, attempt: 1 },
    snapshot, assets: [], articles: [],
    blogs: [{ path: oldPath, content: blog('old'), publishedAt: dates }],
    redirects: [{ from: '/older-title/', to: oldPath }],
  };
  const marker = { releaseId: priorOperation + '-1', hash: manifestReleaseHash(previous) };
  const payload = { type: 'blog', content: blog('new') };
  const redirects = [{ from: '/older-title/', to: newPath }, { from: oldPath, to: newPath }];
  const change = {
    delta: { base: marker, previousPath: oldPath, buildDate: '2026-12-07' },
    delivery: { contentId, operationId, attempt: 1, payload, hash: digest(payload), routes: { canonicalPath: newPath, redirects } },
    snapshot, blogs: [{ path: newPath, content: payload.content, publishedAt: dates }], articles: [], redirects,
  };
  return { previous, marker, change };
};

test('slug changes replace the previous HTML path and retarget its redirects', () => {
  const { previous, marker, change } = inputs();
  const updated = applyPublicationDelta(previous, change, marker);
  assert.deepEqual(updated.blogs.map(blog => blog.path), [newPath]);
  assert.deepEqual(updated.redirects, change.redirects);
  assert.deepEqual(previous.blogs.map(blog => blog.path), [oldPath]);
});

test('a different release cannot be used as the source of a delta', () => {
  const { previous, marker, change } = inputs();
  previous.blogs[0].content.title = 'changed';
  assert.throws(() => applyPublicationDelta(previous, change, marker), /invalid_publication_delta_base/);
});

test('an asset absent from the verified release remains blocked', () => {
  const { previous, marker, change } = inputs();
  change.blogs[0].content.body.doc.content.push({ type: 'assetImage', attrs: { assetId: 'asset_' + 'a'.repeat(32) } });
  change.delivery.hash = digest(change.delivery.payload);
  assert.throws(() => applyPublicationDelta(previous, change, marker), /publication_asset_compatibility_required/);
});
