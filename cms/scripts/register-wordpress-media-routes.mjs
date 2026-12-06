import { createHash } from 'node:crypto';
import { open, realpath, writeFile } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { legacyMediaPath } from '../../packages/content-schema/legacy-media-path.ts';
const check = (value, message) => {
  if (!value) throw Error(message);
};
export async function registerMediaRoutes({
  db,
  apply = false,
  expectedHash,
  expectedCount,
}) {
  const rows = (
    await db
      .prepare(
        `SELECT s.source_url, s.sha256, s.disposition, m.asset_id, m.state, u.asset_json
    FROM wordpress_media_sources s LEFT JOIN wordpress_media_objects m ON m.sha256=s.sha256
    LEFT JOIN media_uploads u ON u.id=m.asset_id ORDER BY s.source_url`,
      )
      .all()
  ).results;
  check(rows.length > 0, 'empty_sources');
  const inputHash = createHash('sha256')
    .update(JSON.stringify(rows))
    .digest('hex');
  const routes = new Map(),
    excluded = new Set();
  for (const row of rows) {
    const url = new URL(row.source_url);
    check(
      ['http:', 'https:'].includes(url.protocol) &&
        ['petiteadventurefilms.com', 'www.petiteadventurefilms.com'].includes(
          url.hostname,
        ) &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash,
      'invalid_source',
    );
    const path = legacyMediaPath(url.pathname);
    check(path, 'invalid_source_path');
    if (row.disposition === 'approved-exclusion') {
      check(row.sha256 === null, 'invalid_exclusion');
      excluded.add(path);
      continue;
    }
    check(
      ['verified-local', 'recovery-verified-local'].includes(row.disposition) &&
        row.state === 'confirmed' &&
        row.asset_json,
      'unconfirmed_asset',
    );
    const asset = JSON.parse(row.asset_json);
    check(
      asset.id === row.asset_id && asset.original.sha256 === row.sha256,
      'asset_mismatch',
    );
    const prior = routes.get(path);
    check(!prior || prior.sha256 === row.sha256, 'normalized_path_conflict');
    if (!prior) routes.set(path, row);
  }
  check(
    [...excluded].every((path) => !routes.has(path)),
    'exclusion_conflict',
  );
  const old = new Map(
    (
      await db
        .prepare(
          'SELECT path,source_url FROM wordpress_media_routes ORDER BY path',
        )
        .all()
    ).results.map((r) => [r.path, r.source_url]),
  );
  for (const [path, source] of old)
    check(routes.get(path)?.source_url === source, 'existing_route_conflict');
  const pending = [...routes].filter(([path]) => !old.has(path));
  if (apply) {
    check(
      expectedHash === inputHash && expectedCount === routes.size,
      'explicit_scope_required',
    );
    for (let start = 0; start < pending.length; start += 50) {
      await db.batch(
        pending
          .slice(start, start + 50)
          .map(([path, row]) =>
            db
              .prepare(
                'INSERT OR IGNORE INTO wordpress_media_routes(path,source_url) VALUES(?,?)',
              )
              .bind(path, row.source_url),
          ),
      );
    }
    const stored = (
      await db
        .prepare(
          'SELECT path,source_url FROM wordpress_media_routes ORDER BY path',
        )
        .all()
    ).results;
    check(
      stored.length === routes.size &&
        stored.every((r) => routes.get(r.path)?.source_url === r.source_url),
      'readback_mismatch',
    );
  }
  return {
    inputHash,
    sources: rows.length,
    paths: routes.size,
    excluded: excluded.size,
    existing: old.size,
    pending: pending.length,
    inserted: apply ? pending.length : 0,
    applied: apply,
  };
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  let proxy;
  try {
    const args = process.argv.slice(2);
    check(
      args.length === 1 ||
        (args.length === 4 &&
          args[1] === '--apply' &&
          /^[a-f0-9]{64}$/.test(args[2]) &&
          /^[1-9]\d*$/.test(args[3])),
      'usage',
    );
    const local = await realpath(
        fileURLToPath(new URL('../../.local', import.meta.url)),
      ),
      output = resolve(args[0]);
    check(
      (await realpath(dirname(output))).startsWith(local + sep),
      'private_output_required',
    );
    const handle = await open(output, 'wx', 0o600);
    await handle.close();
    const { getPlatformProxy } = await import('wrangler');
    proxy = await getPlatformProxy({
      configPath: fileURLToPath(
        new URL('../wrangler.migration-import.jsonc', import.meta.url),
      ),
      envFiles: [],
      persist: false,
      remoteBindings: true,
    });
    const result = await registerMediaRoutes({
      db: proxy.env.DB,
      apply: args.length === 4,
      expectedHash: args[2],
      expectedCount: Number(args[3]),
    });
    await writeFile(output, JSON.stringify(result, null, 2) + '\n', {
      mode: 0o600,
    });
    console.log(JSON.stringify(result));
  } catch {
    console.error(
      'Media route registration failed; existing mappings retained.',
    );
    process.exitCode = 1;
  } finally {
    await proxy?.dispose();
  }
}
