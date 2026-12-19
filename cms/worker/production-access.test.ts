import { readFile, readdir } from 'node:fs/promises';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { unstable_splitSqlQuery } from 'wrangler';
import { expect, test, vi } from 'vitest';
import { createWorkerFixture } from '../src/testing/fixtures';
import type { AppEnvironment } from './app';
import * as auth from './auth';
import worker from './index';

test('production entry gates assets and attachment registration with signed Access identity', async () => {
  const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  const keys = await generateKeyPair('RS256');
  const jwks = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'fixture' }] });
  const origin = 'https://cms.petiteadventurefilms.com';
  expect(config.vars.CMS_ORIGIN).toBe(origin);
  expect(config.vars.MEDIA_ACCOUNT_ID).toBe(config.account_id);
  expect(config.vars.MEDIA_BUCKET_NAME).toBe(config.r2_buckets[0].bucket_name);
  const cors = JSON.parse(await readFile(new URL('../r2.production.cors.json', import.meta.url), 'utf8'));
  expect(cors.rules).toEqual([{ allowed: { origins: [origin], methods: ['PUT'], headers: ['Content-Type'] } }]);
  const issuer = 'https://test.cloudflareaccess.com';
  const jwt = (email: string) => new SignJWT({ email }).setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
    .setSubject(email).setIssuer(issuer).setAudience('prod-test').setExpirationTime('5m').sign(keys.privateKey);
  const first = await jwt('first@example.test');
  const second = await jwt('second@example.test');
  const denied = await jwt('other@example.test');
  const fixture = await createWorkerFixture();
  const authenticate = auth.authenticate;
  // Replace only the remote signing-key lookup. No credentials or cloud storage are used.
  const verifier = vi.spyOn(auth, 'authenticate').mockImplementation((req, env) => authenticate(req, env, jwks));
  try {
    for (const file of (await readdir(new URL('../migrations/', import.meta.url))).filter(f => f.endsWith('.sql')).sort()) {
      const sql = await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8');
      await fixture.db.batch(unstable_splitSqlQuery(sql).map(query => fixture.db.prepare(query)));
    }
    const bucket = await fixture.runtime.getR2Bucket('MEDIA') as unknown as NonNullable<AppEnvironment['MEDIA']>;
    const assets = vi.fn(async () => new Response('app'));
    const env = {
      ...config.vars, ACCESS_ISSUER: issuer, ACCESS_AUDIENCE: 'prod-test',
      ALLOWED_USERS: JSON.stringify(['first', 'second'].map(name => ({ name, email: name + '@example.test' }))),
      DB: fixture.db as unknown as AppEnvironment['DB'], MEDIA: bucket,
      ASSETS: { fetch: assets },
      MEDIA_ACCESS_KEY_ID: 'fixture', MEDIA_SECRET_ACCESS_KEY: 'test-only',
    };
    const call = (token: string, path: string, body?: object, from = origin) => worker.fetch(new Request(origin + path, {
      headers: { 'Cf-Access-Jwt-Assertion': token, Origin: from, 'Content-Type': 'application/json' },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    }), env);
    const wrongHost = new Request('https://other.example.test/api/session', { headers: { 'Cf-Access-Jwt-Assertion': first } });
    expect((await worker.fetch(wrongHost, env)).status).toBe(403);
    expect((await call(denied, '/assets/app.js')).status).toBe(403);
    expect(assets).not.toHaveBeenCalled();
    expect((await call(first, '/cms/events')).status).toBe(200);
    expect((await call(second, '/api/session')).status).toBe(200);
    expect((await call(first, '/api/media/uploads', {}, 'https://other.example.test')).status).toBe(403);
    for (const [mimeType, bytes] of [
      ['application/pdf', Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n')],
      ['image/png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8WQAAAAASUVORK5CYII=', 'base64')],
    ] as const) {
      const sha256 = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
      const start = await call(first, '/api/media/uploads', {
        filename: mimeType === 'image/png' ? 'test.png' : 'test.pdf', operationId: crypto.randomUUID(), mimeType, sizeBytes: bytes.length, sha256,
      });
      expect(start.status).toBe(201);
      const { id, uploadUrl } = await start.json() as { id: string; uploadUrl: string };
      const url = new URL(uploadUrl);
      expect(url.origin).toBe('https://' + config.account_id + '.r2.cloudflarestorage.com');
      expect(url.pathname).toBe('/paf-cms-production-media/uploads/' + id);
      expect(url.searchParams.has('X-Amz-Signature')).toBe(true);
      await bucket.put('uploads/' + id, Uint8Array.from(bytes).buffer);
      const path = '/api/media/' + id;
      expect((await call(second, path + '/complete', {})).status).toBe(403);
      expect((await call(first, path + '/complete', {})).status).toBe(200);
      expect((await call(denied, path + '/file')).status).toBe(403);
      const file = await call(second, path + '/file');
      expect(file.headers.get('Cache-Control')).toBe('no-store');
      expect(Buffer.from(await file.arrayBuffer())).toEqual(bytes);
    }
  } finally { verifier.mockRestore(); await fixture.dispose(); }
}, 30000);
