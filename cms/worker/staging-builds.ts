import { storePublicationCode } from './services/publication-code';
import { displayMedia } from './services/display-media';
import { readLimited, sha256 } from './services/media-files';
import { HostedStaging, type HostedEnvironment } from './services/hosted-staging';

export default {
  async fetch(request: Request, env: HostedEnvironment): Promise<Response> {
    const reply = (status: number, value: unknown = {}) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
    const production = env.PUBLICATION_TARGET === 'production';
    if (production && (env.PRODUCTION_PUBLICATION !== 'enabled' || !env.PRODUCTION_SITE ||
        new URL(request.url).origin !== 'https://paf-publication-production.petiteadventurefilms2.workers.dev')) return reply(503);
    const secret = production ? env.PRODUCTION_BUILD_SECRET : env.STAGING_BUILD_SECRET;
    if (!secret || secret.length < 32) return reply(503);
    const expected = new TextEncoder().encode(`Bearer ${secret}`);
    const received = new TextEncoder().encode(request.headers.get('Authorization') ?? '');
    const [a, b] = await Promise.all([expected, received].map(value => crypto.subtle.digest('SHA-256', value)));
    const left = new Uint8Array(a), right = new Uint8Array(b);
    let difference = 0;
    for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
    if (difference !== 0) return reply(401);
    const action = new URL(request.url).pathname.slice(1);
    if (action.startsWith('code/') && env.PUBLICATION_TARGET === 'migration') {
      try { return reply(await storePublicationCode(request, env, action.slice(5))); }
      catch { return reply(503); }
    }
    const display = /^display\/(asset_[a-f0-9]{32})$/.exec(action);
    if (display && env.PUBLICATION_TARGET === 'migration') {
      try { return await displayMedia(request, env, display[1]); }
      catch { return reply(503); }
    }
    const artifact = /^artifacts\/(blobs\/[a-f0-9]{64}|releases\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-[1-9][0-9]{0,8})$/.exec(action);
    if (artifact && env.PUBLICATION_TARGET === 'migration') {
      try {
        const key = `publication-artifacts/v1/${artifact[1]}`;
        if (request.method === 'GET') {
          const object = await env.MEDIA.get(key);
          return object
            ? new Response(object.body, { headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream' } })
            : reply(404);
        }
        if (request.method !== 'PUT' || !request.body) return reply(404);
        const length = Number(request.headers.get('Content-Length'));
        if (!Number.isSafeInteger(length) || length < 1 || length > 2 * 1024 * 1024) return reply(413);
        const existing = await env.MEDIA.get(key);
        if (existing) {
          await existing.body.cancel();
          return reply(200);
        }
        const bytes = await readLimited(request.body, length);
        if (bytes.byteLength !== length) return reply(400);
        if (artifact[1].startsWith('blobs/') && await sha256(bytes) !== artifact[1].slice(6)) return reply(400);
        await env.MEDIA.put(key, bytes);
        return reply(201);
      } catch { return reply(503); }
    }
    if (request.method !== 'POST' || !['claim','activate','succeed','fail'].includes(action)) return reply(404);
    try {
      const coordinator = new HostedStaging(env);
      if (action === 'claim') return reply(200, await coordinator.claim());
      const reader = request.body?.getReader();
      if (!reader) return reply(400);
      const chunks: Uint8Array[] = []; let size = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length;
        if (size > 8192) { await reader.cancel(); return reply(413); } chunks.push(value); }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(400);
      const accepted = await coordinator.report(action, input);
      // Activation has no terminal result to reconcile. A later unrelated
      // reconciliation error must not hide an already-issued single-use permit.
      if (accepted && action !== 'activate') await coordinator.reconcile();
      return reply(accepted ? 200 : 409);
    } catch { return reply(503); }
  },
  async scheduled(_event: unknown, env: HostedEnvironment) {
    if (env.PUBLICATION_TARGET === 'production' ? env.PRODUCTION_PUBLICATION === 'enabled' && env.PRODUCTION_SITE :
        env.STAGING_SITE_ACCESS_ID && env.STAGING_SITE_ACCESS_SECRET) await new HostedStaging(env).reconcile();
  },
};
