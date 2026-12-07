import { registeredMigrationMedia } from '../registered-migration-media';
import type { Database } from '../repositories/content-drafts';
import type { MediaBucket } from '../routes/media';
import { mediaTypes, readLimited, sha256, type MediaType } from './media-files';

export async function buildPublicationAssets(
  db: Database,
  media: MediaBucket | undefined,
  ids: Set<string>,
  target?: string,
  onlyCandidate = false,
) {
  const assets = [];
  const reusedAssets = [];
  const publicationMedia = [];
  const expectedOriginals = new Map<string, number>();
  type AssetRow = { asset_json: string; confirmed_sha256?: string | null };
  const migrationRows = new Map<string, AssetRow>();
  if (target === 'migration') {
    const references = [...ids];
    // Bind a single, bounded JSON array instead of issuing a D1 query per asset.
    for (let offset = 0; offset < references.length; offset += 1000) {
      const rows = await db.prepare(`SELECT u.id, u.asset_json, m.sha256 AS confirmed_sha256
        FROM json_each(?) AS refs JOIN media_uploads u ON u.id = refs.value
        LEFT JOIN wordpress_media_objects m ON m.asset_id = u.id AND m.state = 'confirmed'`)
        .bind(JSON.stringify(references.slice(offset, offset + 1000)))
        .all<AssetRow & { id: string }>();
      for (const row of rows.results) migrationRows.set(row.id, row);
    }
  }
  let totalBytes = 0;
  for (const id of ids) {
    const row = target === 'migration' ? migrationRows.get(id) : await db
      .prepare('SELECT asset_json FROM media_uploads WHERE id = ?')
      .bind(id).first<AssetRow>();
    if (!row?.asset_json || !/^[a-f0-9]{32}$/.test(id.slice(6)) || !id.startsWith('asset_')) throw new Error('missing_blog_asset');
    if (row.confirmed_sha256 != null) {
      const { storageKey, ...asset } = registeredMigrationMedia(id, row.asset_json, row.confirmed_sha256);
      const expectedSize = expectedOriginals.get(storageKey);
      if (expectedSize !== undefined && expectedSize !== asset.sizeBytes) throw new Error('invalid_registered_migration_media');
      if (!onlyCandidate) expectedOriginals.set(storageKey, asset.sizeBytes);
      reusedAssets.push(asset);
      continue;
    }
    if (target === 'migration') {
      const { original } = JSON.parse(row.asset_json);
      const { storageKey, ...asset } = registeredMigrationMedia(id, row.asset_json, original?.sha256);
      const object = await media?.get(storageKey);
      if (!object || object.size !== asset.sizeBytes) throw new Error('missing_blog_asset');
      const bytes = await readLimited(object.body, asset.sizeBytes);
      if (bytes.byteLength !== asset.sizeBytes || await sha256(bytes) !== asset.sha256)
        throw new Error('invalid_blog_asset');
      publicationMedia.push(asset);
      continue;
    }
    const { original } = JSON.parse(row.asset_json);
    const extension = mediaTypes[original.mimeType as MediaType];
    if (!extension || !Number.isSafeInteger(original.sizeBytes) || original.sizeBytes < 1) throw new Error('invalid_blog_asset');
    totalBytes += original.sizeBytes;
    if (totalBytes > 40 * 1024 * 1024) throw new Error('local_release_assets_too_large');
    const object = await media?.get(original.storageKey);
    if (!object || object.size !== original.sizeBytes) throw new Error('missing_blog_asset');
    const bytes = await readLimited(object.body, original.sizeBytes);
    if (bytes.byteLength !== original.sizeBytes || await sha256(bytes) !== original.sha256) throw new Error('invalid_blog_asset');
    assets.push({ id, extension, bytes: Buffer.from(bytes).toString('base64') });
  }
  if (expectedOriginals.size) await confirmMigrationOriginals(media, expectedOriginals);
  return {
    assets,
    ...(reusedAssets.length ? { reusedAssets } : {}),
    ...(publicationMedia.length ? { publicationMedia } : {}),
  };
}

async function confirmMigrationOriginals(media: MediaBucket | undefined, remaining: Map<string, number>) {
  if (!media?.list) throw new Error('migration_media_inventory_unavailable');
  let cursor: string | undefined;
  do {
    const page = await media.list({ prefix: 'originals/', cursor });
    for (const object of page.objects) {
      const size = remaining.get(object.key);
      if (size === undefined) continue;
      if (object.size !== size) throw new Error('invalid_registered_migration_media');
      remaining.delete(object.key);
    }
    if (!remaining.size) return;
    if (!page.truncated) throw new Error('missing_registered_migration_media');
    if (!page.cursor || page.cursor === cursor) throw new Error('migration_media_inventory_unavailable');
    cursor = page.cursor;
  } while (true);
}
