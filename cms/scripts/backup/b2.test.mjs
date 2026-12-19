import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture, restore } from './generations.mjs';
import { transfer } from './b2.mjs';
const config = {
  B2_BUCKET: 'paf-test',
  B2_REGION: 'us-west-004',
  B2_KEY_ID: 'example',
  B2_APPLICATION_KEY: 'fake',
};
const acl =
  '<AccessControlPolicy><Owner><ID>owner</ID></Owner><AccessControlList><Grant><Grantee><ID>owner</ID></Grantee><Permission>FULL_CONTROL</Permission></Grant></AccessControlList></AccessControlPolicy>';
function fixture(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'paf-b2-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const store = join(base, 'store'),
    input = join(base, 'input'),
    out = join(base, 'pull');
  mkdirSync(join(input, 'objects'), { recursive: true });
  writeFileSync(join(input, 'cms.sql'), 'example');
  writeFileSync(join(input, 'objects', 'x'), 'picture');
  writeFileSync(join(input, 'objects', 'y'), 'picture');
  const { id } = capture(input, store);
  const data = new Map(),
    writes = [];
  const send = async (req) => {
    const url = new URL(req.url);
    assert.equal(url.origin, 'https://s3.us-west-004.backblazeb2.com');
    assert.equal(req.redirect, 'error');
    assert.match(req.headers.get('authorization'), /^AWS4-HMAC-SHA256 /);
    if (url.searchParams.has('acl')) return new Response(acl);
    const key = url.pathname;
    assert.ok(key.startsWith('/paf-test/paf/offline-v1/'));
    if (req.method === 'GET')
      return data.has(key)
        ? new Response(data.get(key))
        : new Response(null, { status: 404 });
    assert.equal(req.method, 'PUT');
    assert.equal(req.headers.get('x-amz-acl'), 'private');
    writes.push(key);
    data.set(key, Buffer.from(await req.arrayBuffer()));
    return new Response(null);
  };
  const push = (transport = send, env = config) =>
    transfer('push', store, id, env, transport);
  const pull = (transport = send) =>
    transfer('pull', out, id, config, transport);
  return { id, store, input, base, out, data, writes, send, push, pull };
}
test('writes each distinct blob once then the manifest; isolated download restores without the source', async (t) => {
  const { id, store, input, base, out, writes, push, pull } = fixture(t);
  assert.deepEqual(await push(), { id, uploaded: 2, committed: true });
  assert.ok(writes.at(-1).endsWith('/generations/' + id + '.json'));
  assert.deepEqual(await push(), { id, uploaded: 0, committed: false });
  rmSync(store, { recursive: true });
  rmSync(input, { recursive: true });
  assert.equal((await pull()).files, 3);
  const dest = join(base, 'restored');
  restore(out, id, dest);
  assert.equal(readFileSync(join(dest, 'objects', 'y'), 'utf8'), 'picture');
  assert.equal(writes.length, 3);
  await assert.rejects(pull(), /invalid_destination/);
});
test('failed PUT leaves no committed manifest; retry sends only missing content', async (t) => {
  const { push, writes, send } = fixture(t);
  await assert.rejects(
    push((req) =>
      req.method === 'PUT' && writes.length === 1
        ? new Response(null, { status: 503 })
        : send(req),
    ),
    /b2_write_failed/,
  );
  assert.equal(writes.length, 1);
  assert.match(writes[0], /\/blobs\//);
  assert.equal((await push()).uploaded, 1);
});
test('public or unknown ACL and missing credentials block any upload', async (t) => {
  const { push, writes, send } = fixture(t);
  for (const body of [
    '<error/>',
    acl.replace(
      '</AccessControlList>',
      '<Grant><Grantee>AllUsers</Grantee></Grant></AccessControlList>',
    ),
  ])
    await assert.rejects(
      push(() => new Response(body)),
      /private_bucket_required/,
    );
  await assert.rejects(push(send, {}), /invalid_b2_config/);
  await assert.rejects(
    push(send, { ...config, B2_REGION: 'us-west-004.invalid' }),
    /invalid_b2_config/,
  );
  assert.equal(writes.length, 0);
});
test('unauthorized read is not considered a missing key; no credentials in errors', async (t) => {
  const { push, send, writes } = fixture(t);
  await assert.rejects(
    push((req) =>
      req.url.includes('acl') ? send(req) : new Response(null, { status: 403 }),
    ),
    /b2_read_failed/,
  );
  await assert.rejects(
    push(() => {
      throw Error('secret');
    }),
    { message: 'b2_connection_failed' },
  );
  assert.equal(writes.length, 0);
});
test('rejects corrupted objects on both retry and recovery, without overwriting', async (t) => {
  const { push, pull, data, out, writes } = fixture(t);
  await push();
  data.set(writes[0], Buffer.from('corrupt'));
  await assert.rejects(push(), /content_mismatch/);
  await assert.rejects(pull(), /content_mismatch/);
  assert.equal(existsSync(out), false);
  assert.equal(writes.length, 3);
});
test('readback failure blocks manifest publication', async (t) => {
  const { push, writes, send } = fixture(t);
  await assert.rejects(
    push((req) =>
      req.method === 'GET' && writes.length ? new Response('x') : send(req),
    ),
    /content_mismatch/,
  );
  assert.equal(writes.length, 1);
});

test('a missing private ACL or changed remote manifest cannot start recovery', async (t) => {
  const { send, push, pull, out, writes, data } = fixture(t);
  await assert.rejects(
    push(() => new Response(null, { status: 403 })),
    /bucket_acl_unavailable/,
  );
  assert.equal(writes.length, 0);
  await push();
  data.set(writes.at(-1), Buffer.from('{}'));
  await assert.rejects(pull(send), /content_mismatch/);
  assert.equal(existsSync(out), false);
});
