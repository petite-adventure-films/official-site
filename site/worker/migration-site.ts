import {
  legacyMediaRedirect,
  migrationMediaOrigin,
  type LegacyMediaEnvironment,
} from '../../cms/worker/legacy-media-redirect';
import { publicationCode, maxCodeBytes } from '../../packages/content-schema/publication-code';
import { publicationMediaIndexPath } from '../../packages/content-schema/publication-media';
import { sha256 } from '../../cms/worker/services/media-files';
import { registeredMigrationMedia } from '../../cms/worker/registered-migration-media';
type Environment = LegacyMediaEnvironment & {
  FORMS?: { fetch(request: Request): Promise<Response> };
  ASSETS: { fetch(request: Request): Promise<Response> };
  MEDIA: { get(key: string): Promise<{ size: number; arrayBuffer(): Promise<ArrayBuffer> } | null> };
};
const unavailable = () => new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });

async function publishedCmsMedia(request: Request, env: Environment, id: string, extension: string, display?: string) {
  const grant = await env.DB.prepare('SELECT sha256, display_sha256 FROM publication_media WHERE asset_id = ?')
    .bind(id).first<{ sha256: string; display_sha256: string | null }>();
  let hash = grant?.sha256;
  if (!hash || (display && grant?.display_sha256 !== display)) {
    // This binding sees only the files belonging to the Worker version handling the request.
    const index = await env.ASSETS.fetch(new Request(new URL(publicationMediaIndexPath, request.url)));
    if (index.status === 404) return display ? missing() : null;
    if (!index.ok) return unavailable();
    const active = await index.json() as Record<string, string>;
    if (display && active[id + '.display'] !== display) return missing();
    hash = active[id];
  }
  if (!hash) return display ? missing() : null;
  const row = await env.DB.prepare('SELECT asset_json FROM media_uploads WHERE id = ?')
    .bind(id).first<{ asset_json: string }>();
  if (!row) return unavailable();
  const original = registeredMigrationMedia(id, row.asset_json, hash);
  const record = JSON.parse(row.asset_json) as {
    original: { mimeType: string };
    renditions?: Array<Pick<typeof original, 'sha256' | 'storageKey' | 'sizeBytes'>>;
  };
  const asset = display ? record.renditions?.[0] : original;
  if (!asset || (display && (extension !== 'webp' || asset.sha256 !== display ||
      asset.storageKey !== `renditions/${display.slice(0, 2)}/${display}.webp`))) return missing();
  if (!display && original.extension !== extension) return missing();
  const object = await env.MEDIA.get(asset.storageKey);
  if (!object || object.size !== asset.sizeBytes) return unavailable();
  const bytes = await object.arrayBuffer();
  if (bytes.byteLength !== asset.sizeBytes || await sha256(bytes) !== asset.sha256) return unavailable();
  return new Response(request.method === 'HEAD' ? null : bytes, { headers: {
    'Content-Type': display ? 'image/webp' : record.original.mimeType,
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
    if (path === '/api/contact' || path === '/api/stripe/checkout') {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (!env.FORMS) return unavailable();
      // Access protects this host. Do not pass its cookies or identity to the forms service.
      const headers = new Headers();
      for (const name of ['content-type', 'origin', 'x-submission-id', 'x-turnstile-token']) {
        const value = request.headers.get(name);
        if (value !== null) headers.set(name, value);
      }
      try {
        return await env.FORMS.fetch(new Request(request, { headers, redirect: 'manual' }));
      } catch { return unavailable(); }
    }
    if (path.startsWith('/api/') || path.startsWith('/stripe/')) return missing();
    if (path === publicationMediaIndexPath) return missing();
    if (path.startsWith('/wp/wp-content/uploads/'))
      return legacyMediaRedirect(request, env);
    const match = /^\/__cms-media\/(asset_[a-f0-9]{32})(?:\.([a-f0-9]{64}))?\.(jpg|png|gif|webp|pdf)$/.exec(path);
    if (match && ['GET', 'HEAD'].includes(request.method)) {
      const [, id, display, extension] = match;
      try {
        // Keep the same immutable address usable by both current and previously served HTML.
        const row = await env.DB.prepare(`SELECT m.sha256, u.asset_json
          FROM wordpress_media_objects m JOIN media_uploads u ON u.id = m.asset_id
          WHERE m.asset_id = ? AND m.state = 'confirmed'`).bind(id)
          .first<{ sha256: string; asset_json: string }>();
        if (row) {
          if (display) return missing();
          const asset = registeredMigrationMedia(id, row.asset_json, row.sha256);
          if (asset.extension !== extension) return new Response(null, { status: 404 });
          return new Response(null, { status: 302, headers: {
            Location: `${migrationMediaOrigin}/media/${asset.id}.${asset.extension}`,
            'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
          } });
        }
        const published = await publishedCmsMedia(request, env, id, extension, display);
        if (published) return published;
      } catch {
        return unavailable();
      }
    }
    const code = publicationCode(path.slice(1));
    if (!code || !['GET', 'HEAD'].includes(request.method)) return env.ASSETS.fetch(request);
    const local = await env.ASSETS.fetch(request);
    if (local.status !== 404) return local;
    try {
      const object = await env.MEDIA.get(code.key);
      if (!object) return missing();
      if (!object.size || object.size > maxCodeBytes) return unavailable();
      return new Response(request.method === 'HEAD' ? null : await object.arrayBuffer(), { headers: {
        'Content-Type': code.mime, 'Content-Length': String(object.size),
        'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
      } });
    } catch { return unavailable(); }
  },
};
