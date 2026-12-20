import Stripe from 'stripe';
import { parseContactPayload, createContactEmailBody } from '../../src/lib/contact';
import { checkout } from './checkout';
import { deliver, address, type MailEnv } from './mail';

export interface Env extends MailEnv {
  SITE_ORIGIN: string;
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET: string;
  TURNSTILE_SECRET: string;
  TEST_WEBHOOK_ORIGIN?: string;
  TEST_RECIPIENT?: string;
}
const reply = (status: number) =>
  Response.json({ success: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } });
const info = 'info@petiteadventurefilms.com';

async function webhook(req: Request, env: Env, live: boolean, to: string) {
  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  let event: Stripe.Event;
  if (!env.STRIPE_WEBHOOK_SECRET) return reply(503);
  const raw = await req.text();
  try {
    event = await stripe.webhooks.constructEventAsync(
      raw,
      req.headers.get('Stripe-Signature') ?? '',
      env.STRIPE_WEBHOOK_SECRET,
      undefined,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    return reply(400);
  }
  if (event.livemode !== live) return reply(400);
  if (event.type !== 'checkout.session.async_payment_succeeded') return reply(200);
  const session = event.data.object;
  if (session.mode !== 'payment' || session.payment_status !== 'paid' || !session.id)
    return reply(400);
  if (!Array.isArray(session.payment_method_types)) return reply(400);
  if (!session.payment_method_types.includes('customer_balance')) return reply(200);
  const ok = await deliver(env, 'bank:' + session.id, {
    to,
    reply: to,
    subject: '支払い完了のお知らせ',
    body:
      '銀行振込の入金を確認しました。Stripeで注文内容を確認し、配送の手配をお願いします。\n' +
      session.id,
  });
  return reply(ok ? 200 : 503);
}

async function handle(req: Request, env: Env) {
  const url = new URL(req.url);
  const live = env.SITE_ORIGIN === 'https://www.petiteadventurefilms.com';
  const to = live ? info : env.TEST_RECIPIENT;
  const hook = url.pathname === '/stripe/notify_payment_succeeded.php';
  // Only Stripe may use the separate test endpoint. The site sends forms via a service binding.
  const expectedOrigin = hook && !live && env.TEST_WEBHOOK_ORIGIN
    ? env.TEST_WEBHOOK_ORIGIN
    : env.SITE_ORIGIN;
  // Production sends from the configured mailbox. Replies and notifications go to info.
  if (live && (env.TEST_RECIPIENT || env.TEST_WEBHOOK_ORIGIN)) return reply(503);
  if (url.origin !== expectedOrigin || !to || !address(to) || !address(env.MAIL_FROM))
    return reply(503);
  const cart = url.pathname === '/api/stripe/checkout';
  if (!hook && !cart && url.pathname !== '/api/contact') return reply(404);
  if (req.method !== 'POST') return reply(405);
  if (cart || hook) {
    const key = env.STRIPE_SECRET_KEY;
    const valid = live ? /^(?:rk|sk)_live_.+$/.test(key) : /^sk_test_.+$/.test(key);
    if (!valid) return reply(503);
  }
  if (hook) return webhook(req, env, live, to);
  if (
    req.headers.get('Origin') !== url.origin ||
    req.headers.get('Content-Type')?.split(';')[0] !== 'application/json'
  )
    return reply(403);
  const token = req.headers.get('X-Turnstile-Token');
  if (!token || token.length > 2048 || !env.TURNSTILE_SECRET) return reply(403);
  const check = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token }),
  });
  if (!check.ok) return reply(503);
  const result = (await check.json()) as { success: boolean; hostname: string; action: string };
  if (
    !result.success ||
    result.hostname !== url.hostname ||
    result.action !== (cart ? 'checkout' : 'contact')
  )
    return reply(403);
  if (cart) return checkout(req, env.STRIPE_SECRET_KEY);
  const id = req.headers.get('X-Submission-Id');
  if (!id || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))
    return reply(400);
  const parsed = parseContactPayload(await req.json().catch(() => null));
  if (!parsed.success || !address(parsed.data.email)) return reply(400);
  const { email, name, message } = parsed.data;
  if (!live && email !== to) return reply(403);
  const fingerprint = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify([id, name, email, message])),
  );
  const key =
    'contact:' +
    Array.from(new Uint8Array(fingerprint), (b) => b.toString(16).padStart(2, '0')).join('');
  if (
    !(await deliver(env, key + ':admin', {
      to,
      reply: email,
      subject: 'お問い合わせ通知',
      body: name + ' 様\n' + email + '\n\n' + message,
    }))
  )
    return reply(503);
  return reply(
    (await deliver(env, key + ':reply', {
      to: email,
      reply: to,
      subject: 'お問い合わせを受け付けました',
      body: createContactEmailBody(parsed.data),
    }))
      ? 200
      : 503,
  );
}
export default {
  async fetch(req: Request, env: Env) {
    try {
      return await handle(req, env);
    } catch {
      return reply(503);
    }
  },
};
