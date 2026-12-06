import {
  legacyMediaRedirect,
  migrationMediaOrigin,
  type LegacyMediaEnvironment,
} from '../../cms/worker/legacy-media-redirect';
import { registeredMigrationMedia } from '../../cms/worker/registered-migration-media';
type Environment = LegacyMediaEnvironment & {
  ASSETS: { fetch(request: Request): Promise<Response> };
};
export default {
  async fetch(request: Request, env: Environment): Promise<Response> {
    const path = new URL(request.url).pathname;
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
      } catch {
        return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    return env.ASSETS.fetch(request);
  },
};
