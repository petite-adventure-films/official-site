import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isolatedPublication } from './isolated-publication.mjs';
import { manifestReleaseHash } from './staging-manifest.mjs';
const input = () => ({
  operationId: crypto.randomUUID(),
  attempt: 1,
  hash: '1'.repeat(64),
  contentId: 'example',
});
const manifest = (delivery) => ({
  delivery,
  blogs: [],
  snapshot: { events: [] },
  assets: [],
  redirects: [],
});
function site(m, fail) {
  const receipt = {
    releaseId: m.delivery.operationId + '-' + m.delivery.attempt,
    releaseHash: manifestReleaseHash(m),
    artifactsHash: 'a'.repeat(64),
  };
  return {
    receipt,
    fetch: async (path) => {
      if (path === '/__release.json')
        return Response.json({
          ...receipt,
          hash: receipt.releaseHash,
          ...fail?.marker,
        });
      if (path === '/__cms-media/publication.json')
        return new Response(null, { status: fail?.index ?? 404 });
      return new Response(receipt.releaseId, { status: fail?.home ?? 200 });
    },
  };
}
test('only verified releases replace the isolated site, including on a retry', async () => {
  let fault,
    builds = 0;
  const a = isolatedPublication(manifest, {}, (m) => {
    builds++;
    if (fault === 'build') throw Error('private');
    return site(m, fault);
  });
  const first = input();
  assert.equal((await a.fetch('/')).status, 503);
  assert.equal((await a.deploy(first)).status, 'succeeded');
  const current = await (await a.fetch('/')).text();
  for (fault of [
    'build',
    { marker: { hash: 'bad' } },
    { marker: { releaseId: 'wrong' } },
    { marker: { artifactsHash: 'wrong' } },
    { home: 500 },
    { index: 200 },
  ]) {
    const d = input(),
      r = await a.deploy(d);
    assert.equal(r.status, 'failed');
    assert.deepEqual(await a.inspect(d), r);
    assert.equal(JSON.stringify(r).includes('private'), false);
    assert.equal(await (await a.fetch('/')).text(), current);
  }
  fault = null;
  const next = input();
  await a.deploy(next);
  await a.deploy(first);
  assert.equal(builds, 8);
  assert.equal(await (await a.fetch('/')).text(), next.operationId + '-1');
  assert.equal((await a.inspect({ ...next, hash: 'other' })).status, 'unknown');
});
test('wrong candidate and simultaneous deployment cannot replace a release', async () => {
  const d = input();
  const bad = isolatedPublication(
    () => manifest({ ...d, action: 'withdraw' }),
    {},
    site,
  );
  assert.equal((await bad.deploy(d)).status, 'failed');
  const a = isolatedPublication(manifest, {}, site);
  const first = a.deploy(d);
  assert.equal((await a.deploy(input())).status, 'unknown');
  assert.equal((await first).status, 'succeeded');
});
