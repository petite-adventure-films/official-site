// @vitest-environment node
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import Stripe from 'stripe';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import forms, { type Env } from '../../worker/forms/index';

const site = 'https://preview.example.com';
const email = 'test@example.org';
const key = 'whsec_fixture';
let db: DatabaseSync;
let env: Env;
let messages: string[];
let outcomes: number[];
let action: string;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../../worker/forms/schema.sql', import.meta.url), 'utf8'));
  env = {
    SITE_ORIGIN: site,
    TEST_RECIPIENT: email,
    MAIL_FROM: 'sender@example.org',
    STRIPE_SECRET_KEY: 'sk_test_fixture',
    STRIPE_WEBHOOK_SECRET: key,
    TURNSTILE_SECRET: 'secret',
    GOOGLE_CLIENT_ID: 'test',
    GOOGLE_CLIENT_SECRET: 'secret',
    GOOGLE_REFRESH_TOKEN: 'refresh',
    DELIVERY_DB: {
      prepare: (sql) => ({
        bind: (id) => ({
          run() {
            return Promise.resolve({ meta: { changes: Number(db.prepare(sql).run(id).changes) } });
          },
          first() {
            return Promise.resolve(
              (db.prepare(sql).get(id) as { state: string } | undefined) ?? null,
            );
          },
        }),
      }),
    },
  };
  messages = [];
  outcomes = [];
  action = 'contact';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify')
        return Response.json({ success: true, hostname: 'preview.example.com', action });
      if (url === 'https://oauth2.googleapis.com/token')
        return Response.json({ access_token: 'token' });
      if (url !== 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
        throw Error('unexpected fetch');
      const requestBody = (await new Response(init.body).json()) as { raw: string };
      messages.push(Buffer.from(requestBody.raw, 'base64url').toString());
      const status = outcomes.shift() ?? 200;
      if (!status) throw Error('lost response');
      return Response.json({}, { status });
    }),
  );
});
afterEach(() => {
  db.close();
  vi.unstubAllGlobals();
});
const id = '5b1446b4-ae4d-4cb0-9677-c7fa80fa5656';
function contact(recipient = email, token = 'valid') {
  return forms.fetch(
    new Request(site + '/api/contact', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: site,
        'X-Submission-Id': id,
        'X-Turnstile-Token': token,
      },
      body: JSON.stringify({ name: '確認', email: recipient, message: '本文' }),
    }),
    env,
  );
}
it('retries only the rejected reply and suppresses completed retries', async () => {
  outcomes = [200, 429, 200];
  expect((await contact()).status).toBe(503);
  expect((await contact()).status).toBe(200);
  expect((await contact()).status).toBe(200);
  expect(messages).toHaveLength(3);
  expect(messages[0]).toContain('Reply-To: ' + email);
  expect(messages[1]).toBe(messages[2]);
  expect(Buffer.from(messages[1].split('\r\n\r\n')[1], 'base64').toString()).toContain('本文');
});
it('blocks concurrent duplicate submissions', async () => {
  await Promise.all([contact(), contact()]);
  expect(messages).toHaveLength(2);
});
it('keeps uncertain delivery pending', async () => {
  outcomes = [0];
  expect((await contact()).status).toBe(503);
  expect((await contact()).status).toBe(503);
  expect(messages).toHaveLength(1);
});
it('rejects unapproved recipients, header injection and missing or wrong challenges', async () => {
  expect((await contact('other@example.org')).status).toBe(403);
  expect((await contact('a,b@example.org')).status).toBe(400);
  expect((await contact(email, '')).status).toBe(403);
  action = 'checkout';
  expect((await contact()).status).toBe(403);
  expect(messages).toHaveLength(0);
});
const paid = 'checkout.session.async_payment_succeeded';
async function hook(type = paid, status = 'paid', secret = key, live = false, origin = site) {
  const payload = JSON.stringify({
    id: crypto.randomUUID(),
    type,
    livemode: live,
    data: {
      object: {
        id: 'cs_test_order',
        payment_status: status,
        payment_method_types: ['customer_balance'],
        mode: 'payment',
      },
    },
  });
  const signature = new Stripe('sk_test_fixture').webhooks.generateTestHeaderString({
    payload,
    secret,
  });
  return forms.fetch(
    new Request(origin + '/stripe/notify_payment_succeeded.php', {
      method: 'POST',
      body: payload,
      headers: { 'Stripe-Signature': signature },
    }),
    env,
  );
}
it('rejects bad signatures, live events in test and unpaid sessions', async () => {
  expect((await hook(paid, 'paid', 'wrong')).status).toBe(400);
  expect((await hook(paid, 'paid', key, true)).status).toBe(400);
  expect((await hook(paid, 'unpaid')).status).toBe(400);
  expect(messages).toHaveLength(0);
});
it('notifies once per paid session regardless of event order and duplicate event IDs', async () => {
  for (const type of [
    'checkout.session.completed',
    'checkout.session.async_payment_failed',
    paid,
    paid,
    'checkout.session.completed',
  ])
    expect((await hook(type)).status).toBe(200);
  expect(messages).toHaveLength(1);
});
it('validates checkout items after a matching challenge and blocks live keys in test', async () => {
  action = 'checkout';
  const request = () =>
    forms.fetch(
      new Request(site + '/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: site, 'X-Turnstile-Token': 'valid' },
        body: JSON.stringify({ requestId: id, items: [] }),
      }),
      env,
    );
  expect((await request()).status).toBe(400);
  for (const liveKey of ['sk_live_fixture', 'rk_live_fixture']) {
    env.STRIPE_SECRET_KEY = liveKey;
    expect((await request()).status).toBe(503);
  }
});
it('uses the visitor for admin replies and the site mailbox for auto replies', async () => {
  env.SITE_ORIGIN = 'https://www.petiteadventurefilms.com';
  delete env.TEST_RECIPIENT;
  const mailbox = 'info@petiteadventurefilms.com';
  const mocked = vi.mocked(fetch);
  mocked.mockResolvedValueOnce(
    Response.json({ success: true, hostname: 'www.petiteadventurefilms.com', action: 'contact' }),
  );
  const res = await forms.fetch(
    new Request(env.SITE_ORIGIN + '/api/contact', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: env.SITE_ORIGIN,
        'X-Submission-Id': id,
        'X-Turnstile-Token': 'valid',
      },
      body: JSON.stringify({ name: '確認', email, message: '本文' }),
    }),
    env,
  );
  expect(res.status).toBe(200);
  expect(messages).toHaveLength(2);
  for (const message of messages) expect(message).toContain('From: ' + env.MAIL_FROM + '\r\n');
  expect(messages[0]).toContain('To: ' + mailbox + '\r\nReply-To: ' + email);
  expect(messages[1]).toContain('To: ' + email + '\r\nReply-To: ' + mailbox);
});

it('accepts only signed Stripe callbacks on the separate test origin', async () => {
  const endpoint = 'https://forms.example.com';
  env.TEST_WEBHOOK_ORIGIN = endpoint;
  expect((await hook()).status).toBe(503);
  for (const path of ['/api/contact', '/api/stripe/checkout']) {
    const req = new Request(endpoint + path, { method: 'POST', headers: { Origin: site } });
    expect((await forms.fetch(req, env)).status).toBe(503);
  }
  expect((await hook(paid, 'paid', 'wrong', false, endpoint)).status).toBe(400);
  expect((await hook(paid, 'paid', key, true, endpoint)).status).toBe(400);
  expect(messages).toHaveLength(0);
  expect((await hook(paid, 'paid', key, false, endpoint)).status).toBe(200);
  expect((await hook(paid, 'paid', key, false, endpoint)).status).toBe(200);
  expect(messages).toHaveLength(1);
});

it.each(['sk_live_fixture', 'rk_live_fixture'])(
  'enforces production webhook checks for %s',
  async (apiKey) => {
    const origin = 'https://www.petiteadventurefilms.com';
    env.SITE_ORIGIN = origin;
    const notify = (live = true) => hook(paid, 'paid', key, live, origin);
    delete env.TEST_RECIPIENT;
    expect((await notify()).status).toBe(503);
    for (const invalid of ['rk_test_fixture', 'pk_live_fixture', 'rk_live_', '']) {
      env.STRIPE_SECRET_KEY = invalid;
      expect((await notify()).status).toBe(503);
    }
    env.STRIPE_SECRET_KEY = apiKey;
    env.TEST_RECIPIENT = email;
    expect((await notify()).status).toBe(503);
    delete env.TEST_RECIPIENT;
    env.TEST_WEBHOOK_ORIGIN = site;
    expect((await notify()).status).toBe(503);
    delete env.TEST_WEBHOOK_ORIGIN;
    expect((await notify(false)).status).toBe(400);
    expect((await hook(paid, 'paid', 'wrong', true, origin)).status).toBe(400);
    expect(messages).toHaveLength(0);
    expect((await notify()).status).toBe(200);
    expect((await notify()).status).toBe(200);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('To: info@petiteadventurefilms.com\r\n');
    expect(messages[0]).toContain('Reply-To: info@petiteadventurefilms.com\r\n');
  },
);
