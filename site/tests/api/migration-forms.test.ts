// @vitest-environment node
import { expect, it, vi } from 'vitest';
import migration from '../../worker/migration-site';

const site = 'https://paf-site-migration.petiteadventurefilms2.workers.dev';
const fetch = vi.fn(async (_req: Request) => Response.json({ success: true }));
const env = { FORMS: { fetch } } as unknown as Parameters<typeof migration.fetch>[1];

it.each(['/api/contact', '/api/stripe/checkout'])('forwards only submission headers for %s', async path => {
  const req = new Request(site + path, {
    method: 'POST',
    headers: {
      Origin: site, 'Content-Type': 'application/json', 'X-Turnstile-Token': 'challenge',
      'X-Submission-Id': 'request', Cookie: 'private', Authorization: 'private',
      'Cf-Access-Jwt-Assertion': 'private',
    },
    body: '{}',
  });
  expect((await migration.fetch(req, env)).status).toBe(200);
  const forwarded = fetch.mock.calls.at(-1)![0];
  expect(forwarded.url).toBe(site + path);
  expect(forwarded.method).toBe('POST');
  expect(await forwarded.text()).toBe('{}');
  expect(Object.fromEntries(forwarded.headers)).toEqual({
    origin: site, 'content-type': 'application/json', 'x-turnstile-token': 'challenge',
    'x-submission-id': 'request',
  });
});

it('does not fall back to static pages on missing bindings, wrong paths or GET', async () => {
  fetch.mockClear();
  for (const path of ['/api/contact/more', '/stripe/notify_payment_succeeded.php']) {
    expect((await migration.fetch(new Request(site + path, { method: 'POST' }), env)).status).toBe(404);
  }
  expect((await migration.fetch(new Request(site + '/api/contact'), env)).status).toBe(405);
  const req = new Request(site + '/api/contact', { method: 'POST' });
  expect((await migration.fetch(req, { ...env, FORMS: undefined })).status).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
});
