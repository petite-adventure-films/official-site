import { createHash } from 'node:crypto';
import { registerMedia } from './register-wordpress-media.mjs';
import { legacyMediaPath } from '../../packages/content-schema/legacy-media-path.ts';
const hash = (v) => createHash('sha256').update(v).digest('hex');
const check = (v, c) => {
  if (!v) throw Error(c);
};
// Register and verify new immutable R2 objects first, then atomically advance URL aliases.
export async function reviseWordpressMedia({
  db,
  bucket,
  readBytes,
  bytes,
  expectedHash,
  apply = false,
}) {
  check(hash(bytes) === expectedHash, 'input_hash_mismatch');
  const input = JSON.parse(bytes);
  check(
    input.schemaVersion === 'wordpress-media-delta/v1' &&
      Number.isFinite(Date.parse(input.capturedAt)) &&
      Array.isArray(input.previous) &&
      input.verification?.schemaVersion ===
        'wordpress-media-usage-verification/v1',
    'invalid_media_delta',
  );
  const previous = new Map(input.previous.map((r) => [r.url, r.sha256]));
  check(previous.size === input.previous.length, 'duplicate_source');
  const current = new Map(
    (
      await db.prepare('SELECT * FROM wordpress_current_media_sources').all()
    ).results.map((r) => [r.source_url, r]),
  );
  const requested = new Map(input.verification.urls.map((r) => [r.url, r]));
  check(
    requested.size === input.verification.urls.length &&
      requested.size === previous.size &&
      requested.size > 0,
    'invalid_source_set',
  );
  const path = (url) => {
    const u = new URL(url);
    check(
      ['petiteadventurefilms.com', 'www.petiteadventurefilms.com'].includes(
        u.hostname,
      ) &&
        ['http:', 'https:'].includes(u.protocol) &&
        !u.username &&
        !u.password &&
        !u.port &&
        !u.search &&
        !u.hash,
      'invalid_source_url',
    );
    const p = legacyMediaPath(u.pathname);
    check(p, 'invalid_source_path');
    return p;
  };
  const plans = [];
  for (const [url, row] of requested) {
    const e = row.evidence;
    check(
      e.state === 'verified-local' &&
        /^[a-f0-9]{64}$/.test(e.sha256) &&
        /^[a-f0-9]{64}$/.test(previous.get(url)),
      'verified_bytes_required',
    );
    const key = hash(`${expectedHash}:${url}`),
      done = await db
        .prepare(
          'SELECT sha256 FROM wordpress_media_updates WHERE operation_key=?',
        )
        .bind(key)
        .first();
    if (done) {
      check(done.sha256 === e.sha256, 'operation_reused');
      continue;
    }
    check(current.get(url)?.sha256 === previous.get(url), 'source_changed');
    const p = path(url);
    for (const [alias] of current)
      if (path(alias) === p)
        check(
          requested.get(alias)?.evidence.sha256 === e.sha256,
          'all_path_aliases_required',
        );
    // Even preflight checks actual acquired bytes, not just asserted hashes.
    const b = await readBytes(e);
    check(
      b.byteLength === e.sizeBytes && hash(b) === e.sha256,
      'media_bytes_mismatch',
    );
    if (e.sha256 !== previous.get(url)) plans.push({ url, key, row });
  }
  if (apply && plans.length) {
    const registered = await registerMedia({
      report: input.verification,
      db,
      bucket,
      readBytes,
      objectsOnly: true,
    });
    check(registered.complete, 'registration_incomplete');
    await db.batch(
      plans.map(({ url, key, row }) =>
        db
          .prepare(
            'INSERT INTO wordpress_media_updates(operation_key,source_url,previous_sha256,sha256,evidence_json,captured_at) VALUES(?,?,?,?,?,?)',
          )
          .bind(
            key,
            url,
            previous.get(url),
            row.evidence.sha256,
            JSON.stringify({ inputHash: expectedHash, evidence: row.evidence }),
            input.capturedAt,
          ),
      ),
    );
  }
  return {
    schemaVersion: 'wordpress-media-delta-result/v1',
    inputHash: expectedHash,
    checked: requested.size,
    changed: plans.length,
    applied: apply ? plans.length : 0,
  };
}

// Private local artifacts, dedicated remote target; default is byte-checking preflight.
if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  let proxy, output;
  try {
    const { realpath, readFile, open, writeFile, lstat } =
      await import('node:fs/promises');
    const { resolve, dirname, sep, join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const [inputArg, outputArg, expectedHash, ...flags] = process.argv.slice(2);
    check(
      inputArg &&
        outputArg &&
        /^[a-f0-9]{64}$/.test(expectedHash ?? '') &&
        (flags.length === 0 || (flags.length === 1 && flags[0] === '--apply')),
      'usage',
    );
    const local = await realpath(
      fileURLToPath(new URL('../../.local', import.meta.url)),
    );
    const input = await realpath(resolve(inputArg));
    output = resolve(outputArg);
    check(
      [input, await realpath(dirname(output))].every((p) =>
        p.startsWith(local + sep),
      ),
      'private_paths_required',
    );
    const handle = await open(output, 'wx', 0o600);
    await handle.close();
    const bytes = await readFile(input, 'utf8');
    check(hash(bytes) === expectedHash, 'input_hash_mismatch');
    const { getPlatformProxy } = await import('wrangler');
    proxy = await getPlatformProxy({
      configPath: fileURLToPath(
        new URL('../wrangler.migration-import.jsonc', import.meta.url),
      ),
      envFiles: [],
      persist: false,
      remoteBindings: true,
    });
    const result = await reviseWordpressMedia({
      db: proxy.env.DB,
      bucket: proxy.env.MEDIA,
      bytes,
      expectedHash,
      apply: flags.length === 1,
      readBytes: async (e) => {
        const root = await realpath(e.cache);
        check(
          root.startsWith(local + sep) &&
            /^blobs\/[a-f0-9]{64}\.(jpg|png|gif|webp|pdf)$/.test(e.localPath),
          'invalid_cache',
        );
        const path = join(root, e.localPath);
        check(
          (await realpath(path)).startsWith(root + sep) &&
            !(await lstat(path)).isSymbolicLink(),
          'invalid_cache',
        );
        return readFile(path);
      },
    });
    await writeFile(output, JSON.stringify(result, null, 2) + '\n', {
      mode: 0o600,
    });
    console.log(JSON.stringify(result));
  } catch {
    console.error(
      'Media revision stopped. Confirmed objects are retained; use the same input and a new private output to resume.',
    );
    process.exitCode = 1;
  } finally {
    await proxy?.dispose();
  }
}
