import { AwsClient } from 'aws4fetch';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
  mkdtempSync,
  renameSync,
  rmSync,
  existsSync,
} from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGeneration, verifyGeneration } from './generations.mjs';

const limit = 128 * 1024 * 1024;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
function check(ok, code) {
  if (!ok) throw Error(code);
}
function checkBytes(bytes, hash) {
  check(bytes.length <= limit && sha(bytes) === hash, 'content_mismatch');
  return bytes;
}
function read(root, key, hash) {
  const path = join(root, key);
  check(
    realpathSync(path) === path && statSync(path).size <= limit,
    'invalid_local_file',
  );
  return checkBytes(readFileSync(path), hash);
}
function files(bytes, id) {
  const generation = parseGeneration(bytes, id);
  const unique = new Map();
  for (const { sha256, size } of generation.files) {
    check(
      size <= limit && (!unique.has(sha256) || unique.get(sha256) === size),
      'invalid_object_size',
    );
    unique.set(sha256, size);
  }
  return [...unique].map(([hash, size]) => ({
    hash,
    size,
    key: 'blobs/' + hash.slice(0, 2) + '/' + hash,
  }));
}
async function bounded(response, max) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    check(total <= max, 'response_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

// This transport accepts no endpoint override and never follows redirects.
async function connect(env, send) {
  const {
    B2_REGION: region,
    B2_BUCKET: bucket,
    B2_KEY_ID: accessKeyId,
    B2_APPLICATION_KEY: secretAccessKey,
  } = env;
  check(
    /^[a-z]{2}-[a-z]+-[0-9]{3}$/.test(region ?? '') &&
      /^[a-z0-9][a-z0-9-]{4,48}[a-z0-9]$/.test(bucket ?? '') &&
      accessKeyId &&
      secretAccessKey,
    'invalid_b2_config',
  );
  const base = 'https://s3.' + region + '.backblazeb2.com/' + bucket;
  const client = new AwsClient({
    service: 's3',
    region,
    accessKeyId,
    secretAccessKey,
  });
  async function call(path, body) {
    const req = await client.sign(base + path, {
      method: body ? 'PUT' : 'GET',
      body,
      headers: body
        ? {
            'x-amz-acl': 'private',
            'x-amz-content-sha256': sha(body),
            'Content-Type': 'application/octet-stream',
          }
        : {},
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
    });
    try {
      return await send(req);
    } catch {
      throw Error('b2_connection_failed');
    }
  }
  const acl = await call('/?acl');
  check(acl.status === 200, 'bucket_acl_unavailable');
  const xml = (await bounded(acl, 65536)).toString();
  // Only accept the owner-only ACL structure returned by B2. Fail closed on extra grants.
  const tags = [...xml.matchAll(/<([a-zA-Z][a-zA-Z0-9:]*)\b/g)]
    .map((m) => m[1])
    .filter((tag) => tag !== 'DisplayName');
  const ids = [...xml.matchAll(/<ID>([^<]+)<\/ID>/g)].map((m) => m[1]);
  check(
    tags.join('/') ===
      'AccessControlPolicy/Owner/ID/AccessControlList/Grant/Grantee/ID/Permission' &&
      !xml.includes('<!') &&
      ids.length === 2 &&
      ids[0] === ids[1] &&
      xml.includes('</AccessControlPolicy>') &&
      (xml.match(/<Grant>/g) ?? []).length === 1 &&
      xml.includes('<Permission>FULL_CONTROL</Permission>') &&
      !/Group|AllUsers|<URI>|<Permission>READ/.test(xml),
    'private_bucket_required',
  );
  async function get(key, hash, max, optional = false) {
    const res = await call('/paf/offline-v1/' + key);
    if (res.status === 404 && optional) {
      await res.body?.cancel();
      return null;
    }
    check(res.status === 200, 'b2_read_failed');
    return checkBytes(await bounded(res, max), hash);
  }
  async function put(key, hash, bytes) {
    if (await get(key, hash, bytes.length, true)) return false;
    const response = await call('/paf/offline-v1/' + key, bytes);
    await response.body?.cancel();
    check(response.status === 200, 'b2_write_failed');
    await get(key, hash, bytes.length);
    return true;
  }
  return { get, put };
}

export async function transfer(action, store, id, env, send = fetch) {
  check(
    ['push', 'pull'].includes(action) &&
      typeof id === 'string' &&
      /^[0-9a-f]{64}$/.test(id),
    'invalid_arguments',
  );
  const manifest = 'generations/' + id + '.json';
  if (action === 'push') {
    const root = realpathSync(store);
    const bytes = read(root, manifest, id);
    const items = files(bytes, id);
    verifyGeneration(root, id);
    const remote = await connect(env, send);
    let uploaded = 0;
    for (const { key, hash } of items) {
      if (await remote.put(key, hash, read(root, key, hash))) uploaded++;
    }
    // The manifest is the commit point, always transferred last.
    const committed = await remote.put(manifest, id, bytes);
    return { id, uploaded, committed };
  }
  const dest = resolve(store);
  check(
    !existsSync(dest) && realpathSync(dirname(dest)) === dirname(dest),
    'invalid_destination',
  );
  const remote = await connect(env, send);
  const bytes = await remote.get(manifest, id, limit);
  const items = files(bytes, id);
  const tmp = mkdtempSync(dest + '.tmp-');
  try {
    function save(key, body) {
      const path = join(tmp, key);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, body, { flag: 'wx', mode: 0o600 });
    }
    for (const { key, hash, size } of items)
      save(key, await remote.get(key, hash, size));
    save(manifest, bytes);
    const result = verifyGeneration(tmp, id);
    check(!existsSync(dest), 'destination_exists');
    renameSync(tmp, dest);
    return result;
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length === 5, 'invalid_arguments');
    const [, , action, store, id] = process.argv;
    console.log(JSON.stringify(await transfer(action, store, id, process.env)));
  } catch (e) {
    console.error(
      /^[a-z_]+$/.test(e.message) ? e.message : 'b2_transfer_failed',
    );
    process.exitCode = 1;
  }
}
