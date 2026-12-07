import {
  legacyMediaRedirect,
  migrationMediaOrigin,
  type LegacyMediaEnvironment,
} from '../../cms/worker/legacy-media-redirect';
import { publicationMediaIndexPath } from '../../packages/content-schema/publication-media';
import { sha256 } from '../../cms/worker/services/media-files';
import { registeredMigrationMedia } from '../../cms/worker/registered-migration-media';
type Environment = LegacyMediaEnvironment & {
  ASSETS: { fetch(request: Request): Promise<Response> };
  MEDIA: { get(key: string): Promise<{ size: number; arrayBuffer(): Promise<ArrayBuffer> } | null> };
};
const unavailable = () => new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

async function publishedCmsMedia(request: Request, env: Environment, id: string, extension: string) {
  const grant = await env.DB.prepare('SELECT sha256 FROM publication_media WHERE asset_id = ?')
    .bind(id).first<{ sha256: string }>();
  let hash = grant?.sha256;
  if (!hash) {
    // This binding sees only the files belonging to the Worker version handling the request.
    const index = await env.ASSETS.fetch(new Request(new URL(publicationMediaIndexPath, request.url)));
    if (index.status === 404) return null;
    if (!index.ok) return unavailable();
    hash = (await index.json() as Record<string, string>)[id];
  }
  if (!hash) return null;
  const row = await env.DB.prepare('SELECT asset_json FROM media_uploads WHERE id = ?')
    .bind(id).first<{ asset_json: string }>();
  if (!row) return unavailable();
  const asset = registeredMigrationMedia(id, row.asset_json, hash);
  if (asset.extension !== extension) return missing();
  const object = await env.MEDIA.get(asset.storageKey);
  if (!object || object.size !== asset.sizeBytes) return unavailable();
  const bytes = await object.arrayBuffer();
  if (bytes.byteLength !== asset.sizeBytes || await sha256(bytes) !== asset.sha256) return unavailable();
  return new Response(request.method === 'HEAD' ? null : bytes, { headers: {
    'Content-Type': JSON.parse(row.asset_json).original.mimeType,
    'Content-Length': String(asset.sizeBytes),
    'Content-Disposition': `${extension === 'pdf' ? 'attachment' : 'inline'}; filename="${id}.${extension}"`,
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: `"${asset.sha256}"`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'",
  } });
}

export default {
  async fetch(request: Request, env: Environment): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === publicationMediaIndexPath) return missing();
    if (path.startsWith('/wp/wp-content/uploads/'))
      return legacyMediaRedirect(request, env);
    const match = /^\/__cms-media\/(asset_[a-f0-9]{32})\.(jpg|png|gif|webp|pdf)$/.exec(path);
    if (match && ['GET', 'HEAD'].includes(request.method)) {
      const [, id, extension] = match;
      try {
        // Keep the same immutable address usable by both current and previously served HTML.
        const row = await env.DB.prepare(`SELECT m.sha256, u.asset_json
          FROM wordpress_media_objects m JOIN media_uploads u ON u.id = m.asset_id
          WHERE m.asset_id = ? AND m.state = 'confirmed'`).bind(id)
          .first<{ sha256: string; asset_json: string }>();
        if (row) {
          const asset = registeredMigrationMedia(id, row.asset_json, row.sha256);
          if (asset.extension !== extension) return new Response(null, { status: 404 });
          return new Response(null, { status: 302, headers: {
            Location: `${migrationMediaOrigin}/media/${asset.id}.${asset.extension}`,
            'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
          } });
        }
        const published = await publishedCmsMedia(request, env, id, extension);
        if (published) return published;
      } catch {
        return unavailable();
      }
    }
    return env.ASSETS.fetch(request);
  },
};
