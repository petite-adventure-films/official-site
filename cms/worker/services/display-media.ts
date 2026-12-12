import type { HostedEnvironment } from './hosted-staging';
import { registeredMigrationMedia } from '../registered-migration-media';
import { inspectMedia, readLimited, sha256 } from './media-files';

// The authenticated builder may only process assets in its current frozen job.
export async function displayMedia(request: Request, env: HostedEnvironment, id: string) {
  const token = request.headers.get('X-Claim');
  const row = await env.DB.prepare(`SELECT u.asset_json, json_extract(item.value,'$.sha256') AS digest
    FROM hosted_staging_jobs j, json_each(j.publication_media_json) item
    JOIN media_uploads u ON u.id=json_extract(item.value,'$.id')
    WHERE j.state='building' AND j.claim_token=? AND u.id=?
    AND json_extract(u.request_json,'$.displayVersion')=1`)
    .bind(token, id).first<{ asset_json: string; digest: string }>();
  const empty = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!row) return empty(request.method === 'GET' ? 204 : 403);
  const source = registeredMigrationMedia(id, row.asset_json, row.digest);
  const asset = JSON.parse(row.asset_json);
  if (!['jpg','png','webp'].includes(source.extension)) return empty(415);
  const existing = asset.renditions[0];
  if (existing) {
    const object = await env.MEDIA.get(existing.storageKey);
    if (!object || object.size !== existing.sizeBytes ||
        await sha256(await readLimited(object.body, object.size)) !== existing.sha256) return empty(503);
    return Response.json({ sha256: existing.sha256 }, { headers: { 'Cache-Control': 'no-store' } });
  }
  // An existing grant must not make a later, unactivated conversion visible.
  // Once published, the asset's rendition set is immutable.
  if (await env.DB.prepare('SELECT asset_id FROM publication_media WHERE asset_id=?').bind(id).first())
    return empty(request.method === 'GET' ? 204 : 409);
  if (request.method === 'GET') {
    const object = await env.MEDIA.get(source.storageKey);
    if (!object || object.size !== source.sizeBytes) return empty(503);
    return new Response(object.body, { headers: { 'Cache-Control': 'no-store', 'Content-Type': asset.original.mimeType } });
  }
  if (request.method !== 'PUT' || !request.body) return empty(405);
  const bytes = await readLimited(request.body, source.sizeBytes);
  if (bytes.byteLength >= source.sizeBytes) return empty(413);
  const { width, height } = inspectMedia(bytes, 'image/webp');
  if (width !== 960 || !height) return empty(422);
  const digest = await sha256(bytes);
  const storageKey = `renditions/${digest.slice(0, 2)}/${digest}.webp`;
  await env.MEDIA.put(storageKey, bytes, { httpMetadata: { contentType: 'image/webp' } });
  asset.renditions.push({ purpose: 'display', format: 'webp', mimeType: 'image/webp',
    width, height, sizeBytes: bytes.byteLength, sha256: digest, storageKey });
  const saved = await env.DB.prepare(`UPDATE media_uploads SET asset_json=? WHERE id=? AND asset_json=?
    AND NOT EXISTS (SELECT 1 FROM publication_media WHERE asset_id=media_uploads.id)
    AND EXISTS (SELECT 1 FROM hosted_staging_jobs WHERE claim_token=? AND state='building') RETURNING id`)
    .bind(JSON.stringify(asset), id, row.asset_json, token).first();
  return saved ? Response.json({ sha256: digest }) : empty(409);
}
