import { legacyMediaPath } from '../../packages/content-schema/legacy-media-path';
import {
  mediaTypes,
  maxMediaBytes,
} from '../../packages/content-schema/media-policy';
export type LegacyMediaEnvironment = {
  DB: {
    prepare(sql: string): {
      bind(...args: string[]): { first<T>(): Promise<T | null> };
    };
  };
};
export const migrationMediaOrigin =
  'https://paf-cms-migration-media.petiteadventurefilms2.workers.dev';
export async function legacyMediaRedirect(
  request: Request,
  env: LegacyMediaEnvironment,
  target: 'migration' | 'production-rehearsal' = 'migration',
): Promise<Response> {
  const reply = (status: number) =>
    new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  const path = legacyMediaPath(new URL(request.url).pathname);
  if (!path) return reply(404);
  if (!['GET', 'HEAD'].includes(request.method)) return reply(405);
  try {
    const current=await env.DB.prepare("SELECT 1 FROM sqlite_master WHERE name='wordpress_current_media_sources'").bind().first();
    const sources=current?'wordpress_current_media_sources':'wordpress_media_sources';
    const row = await env.DB.prepare(
      `SELECT m.asset_id, m.sha256, u.asset_json
      FROM wordpress_media_routes r
      JOIN ${sources} s ON s.source_url=r.source_url
      JOIN wordpress_media_objects m ON m.sha256=s.sha256
      JOIN media_uploads u ON u.id=m.asset_id
      WHERE r.path=? AND m.state='confirmed'
        AND s.disposition IN ('verified-local','recovery-verified-local')`,
    )
      .bind(path)
      .first<{ asset_id: string; sha256: string; asset_json: string }>();
    if (!row) return reply(404);
    const asset = JSON.parse(row.asset_json),
      original = asset.original;
    const mime = original?.mimeType as keyof typeof mediaTypes;
    if (
      !/^asset_[a-f0-9]{32}$/.test(row.asset_id) ||
      asset.id !== row.asset_id ||
      !/^[a-f0-9]{64}$/.test(row.sha256) ||
      original?.sha256 !== row.sha256 ||
      !Object.hasOwn(mediaTypes, mime) ||
      !Number.isSafeInteger(original.sizeBytes) ||
      original.sizeBytes < 1 ||
      original.sizeBytes > maxMediaBytes(mime) ||
      original.storageKey !==
        `originals/${row.sha256.slice(0, 2)}/${row.sha256}.${mediaTypes[mime]}`
    )
      return reply(503);
    // Never copy query strings into the target or construct a target from user input.
    const origin = target === 'production-rehearsal'
      ? 'https://www.petiteadventurefilms.com'
      : migrationMediaOrigin;
    return new Response(null, {
      status: 301,
      headers: {
        Location: `${origin}/media/${row.asset_id}.${mediaTypes[mime]}`,
        'Cache-Control': 'public, max-age=300',
        'Referrer-Policy': 'no-referrer',
      },
    });
  } catch {
    return reply(503);
  }
}
