import { mediaTypes, maxMediaBytes } from '../../packages/content-schema/media-policy';
import { legacyMediaRedirect } from '../../cms/worker/legacy-media-redirect';
import wordpressMedia from '../../cms/worker/migration-media';

type Bindings = Parameters<typeof wordpressMedia.fetch>[1] & {
  FORMS?: { fetch(req: Request): Promise<Response> };
  ASSETS: { fetch(req: Request): Promise<Response> };
};
const reject = (status: number) =>
  new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
const types = new Map<string, string>(Object.entries(mediaTypes).map(([mime, ext]) => [ext, mime]));

// WordPress has a separate confirmed direct-download ledger. CMS uploads require a release grant.
export function productionCandidate(
  grants: Partial<Record<string, { sha256: string; extension: string; display?: string }>>,
) {
  return {
    async fetch(request: Request, env: Bindings): Promise<Response> {
      const url = new URL(request.url);
      if (url.origin !== 'https://www.petiteadventurefilms.com') return reject(403);
      const path = url.pathname;
      if (request.method === 'POST') {
        const webhook = path === '/stripe/notify_payment_succeeded.php';
        if (!webhook && path !== '/api/contact' && path !== '/api/stripe/checkout')
          return reject(405);
        if (!env.FORMS) return reject(503);
        // Keep the signed body intact. Never forward cookies or caller credentials.
        const headers = new Headers();
        const allowed = webhook
          ? ['content-type', 'stripe-signature']
          : ['content-type', 'origin', 'x-submission-id', 'x-turnstile-token'];
        for (const name of allowed) {
          const value = request.headers.get(name);
          if (value !== null) headers.set(name, value);
        }
        try {
          return await env.FORMS.fetch(new Request(request, { headers, redirect: 'manual' }));
        } catch {
          return reject(503);
        }
      }
      if (!['GET', 'HEAD'].includes(request.method)) return reject(405);
      // Static asset lookup may decode URL escapes before resolving a filename.
      try {
        const decoded = decodeURIComponent(path);
        if (decoded !== path && (decoded.startsWith('/__cms-media/') || /%2f|%5c|%25/i.test(path)))
          return reject(404);
      } catch {
        return reject(404);
      }
      if (path.startsWith('/wp/wp-content/uploads/'))
        return legacyMediaRedirect(request, env, 'production-rehearsal');
      if (path.startsWith('/media/asset_')) return wordpressMedia.fetch(request, env);
      if (!path.startsWith('/__cms-media/')) {
        if (path.startsWith('/api/') || path.startsWith('/stripe/')) return reject(404);
        return env.ASSETS.fetch(request);
      }
      const match =
        /^\/__cms-media\/(asset_[a-f0-9]{32})(?:\.([a-f0-9]{64}))?\.(jpg|gif|png|webp|pdf)$/.exec(
          path,
        );
      if (!match) return reject(404);
      try {
        const [, id, display, ext] = match;
        const grant = grants[id];
        if (!grant || (!display && grant.extension !== ext)) return reject(404);
        const digest = grant.sha256;
        if (
          !/^[a-f0-9]{64}$/.test(digest) ||
          (display && (ext !== 'webp' || grant.display !== display))
        )
          return reject(404);
        const sha = display || digest;
        const mime = types.get(ext);
        if (!mime) return reject(404);
        const key =
          (display ? 'renditions/' : 'originals/') + sha.slice(0, 2) + '/' + sha + '.' + ext;
        const object = await env.MEDIA.get(key);
        if (!object) return reject(503);
        if (object.size < 1 || object.size > maxMediaBytes(mime)) return reject(503);
        const bytes = await object.arrayBuffer();
        const checksum = Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
          (b) => b.toString(16).padStart(2, '0'),
        ).join('');
        if (bytes.byteLength !== object.size || checksum !== sha) return reject(503);
        return new Response(request.method === 'GET' ? bytes : null, {
          headers: {
            'Content-Type': mime,
            'Content-Length': String(bytes.byteLength),
            'X-Content-Type-Options': 'nosniff',
            'Content-Disposition':
              (ext === 'pdf' ? 'attachment' : 'inline') + '; filename="' + id + '.' + ext + '"',
            'Content-Security-Policy': "sandbox; default-src 'none'",
            'Cache-Control': 'private, no-store',
          },
        });
      } catch {
        return reject(503);
      }
    },
  };
}
