// Run a Wrangler dry-run bundle in workerd, with local D1 and no external calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import Stripe from 'stripe';
const { Miniflare, Response } = createRequire(new URL('../../cms/package.json', import.meta.url))(
  'miniflare',
);
const production = process.argv[3] === '--production-fixture';
const origin = production ? 'https://www.petiteadventurefilms.com' : 'https://forms.example.test';
const email = 'recipient@example.test';
const secret = 'whsec_fixture';
const calls = [];
const statuses = [200, 429, 200];
const config = JSON.parse(
  readFileSync(
    new URL(
      production ? '../wrangler.forms.production.jsonc' : '../wrangler.forms.jsonc',
      import.meta.url,
    ),
    'utf8',
  ),
);
if (production) {
  assert.equal(config.vars.SITE_ORIGIN, origin);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.equal(config.d1_databases[0].database_name, 'paf-forms-production-db');
  assert.equal(config.d1_databases[0].binding, 'DELIVERY_DB');
  assert(!config.vars.TEST_WEBHOOK_ORIGIN && !config.vars.TEST_RECIPIENT);
}
const forms = {
  name: config.name,
  modules: true,
  script: readFileSync(process.argv[2], 'utf8'),
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags,
  d1Databases: ['DELIVERY_DB'],
  bindings: {
    SITE_ORIGIN: origin,
    MAIL_FROM: 'sender@example.test',
    ...(production ? {} : { TEST_RECIPIENT: email }),
    TURNSTILE_SECRET: 'fixture',
    STRIPE_SECRET_KEY: production ? 'sk_live_fixture' : 'sk_test_fixture',
    STRIPE_WEBHOOK_SECRET: secret,
    GOOGLE_CLIENT_ID: 'fixture',
    GOOGLE_CLIENT_SECRET: 'fixture',
    GOOGLE_REFRESH_TOKEN: 'fixture',
  },
  outboundService: async (req) => {
    const url = new URL(req.url);
    const body = await req.text();
    const path = url.host + url.pathname;
    calls.push({ path, body, id: req.headers.get('idempotency-key') });
    switch (path) {
      case 'challenges.cloudflare.com/turnstile/v0/siteverify':
        return Response.json({
          success: true,
          hostname: new URL(origin).hostname,
          action: new URLSearchParams(body).get('response'),
        });
      case 'oauth2.googleapis.com/token':
        return Response.json({ access_token: 'fixture' });
      case 'gmail.googleapis.com/gmail/v1/users/me/messages/send':
        return Response.json({}, { status: statuses.shift() ?? 200 });
      case 'api.stripe.com/v1/customers':
        return Response.json({ id: 'cus_fixture' });
      case 'api.stripe.com/v1/checkout/sessions':
        return Response.json({ url: 'https://checkout.stripe.com/fixture' });
      default:
        return new Response(null, { status: 400 });
    }
  },
};
const siteBundle = production && process.argv[4];
const mf = new Miniflare({
  workers: [
    ...(siteBundle
      ? [
          {
            name: 'paf-site-production',
            modules: true,
            script: readFileSync(siteBundle, 'utf8'),
            compatibilityDate: config.compatibility_date,
            serviceBindings: { FORMS: config.name },
            outboundService: () => new Response(null, { status: 502 }),
          },
        ]
      : []),
    forms,
  ],
});
try {
  const db = await mf.getD1Database('DELIVERY_DB', config.name);
  await db
    .prepare(readFileSync(new URL('../worker/forms/schema.sql', import.meta.url), 'utf8'))
    .run();
  const id = crypto.randomUUID();
  const post = async (path, body, headers) => {
    const res = await mf.dispatchFetch(origin + path, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      body,
    });
    await res.text();
    return res.status;
  };
  const contact = () =>
    post('/api/contact', JSON.stringify({ name: '検証', message: '本文', email }), {
      'X-Turnstile-Token': 'contact',
      'X-Submission-Id': id,
    });
  assert.equal(await contact(), 503);
  assert.equal(await contact(), 200);
  assert.equal(await contact(), 200);
  const sends = () => calls.filter((c) => c.path.startsWith('gmail.'));
  assert.equal(sends().length, 3);
  assert.equal(sends()[1].body, sends()[2].body);
  const buy = () =>
    post(
      '/api/stripe/checkout',
      JSON.stringify({
        requestId: id,
        items: [{ name: 'my_indian_diary', type: '一般', disc: 'DVD', quantity: 1, amount: 1 }],
      }),
      { 'X-Turnstile-Token': 'checkout' },
    );
  assert.equal(await buy(), 200);
  assert.equal(await buy(), 200);
  const orders = calls.filter((c) => c.path.endsWith('/sessions'));
  assert.equal(orders.length, 2);
  for (const order of orders) {
    assert.equal(order.id, 'checkout-session-' + id);
    const params = new URLSearchParams(order.body);
    assert.equal(params.get('line_items[0][price_data][unit_amount]'), '3000');
    assert.equal(params.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '0');
    assert.equal(params.get('success_url'), origin + '/pafshop/thanks/#checkout=' + id);
    assert.equal(params.get('cancel_url'), origin + '/pafshop/cancel/#checkout=' + id);
  }
  const payload = JSON.stringify({
    livemode: production,
    type: 'checkout.session.async_payment_succeeded',
    data: {
      object: {
        id: production ? 'cs_live_fixture' : 'cs_test_fixture',
        payment_status: 'paid',
        mode: 'payment',
        payment_method_types: ['customer_balance'],
      },
    },
  });
  const signature = new Stripe('sk_test_fixture').webhooks.generateTestHeaderString({
    payload,
    secret,
  });
  const hook = () =>
    post('/stripe/notify_payment_succeeded.php', payload, { 'Stripe-Signature': signature });
  assert.equal(await hook(), 200);
  assert.equal(await hook(), 200);
  assert.equal(sends().length, 4);
  assert.equal(
    await db.prepare("SELECT count(*) FROM deliveries WHERE state='sent'").first('count(*)'),
    3,
  );
  console.log('workerd / D1: contact retry, checkout and duplicate webhook passed');
} finally {
  await mf.dispose();
}
