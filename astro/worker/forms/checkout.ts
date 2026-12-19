import Stripe from 'stripe';
import { parseCheckoutPayload } from '../../src/lib/checkout.js';

function jsonResponse(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function checkout(request: Request, apiKey: string): Promise<Response> {
  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const parsed = parseCheckoutPayload(requestBody);
  if ('error' in parsed) {
    return jsonResponse({ error: parsed.error }, 400);
  }

  if (!apiKey) {
    console.error('STRIPE_SECRET_KEY is not configured');
    return jsonResponse({ error: 'Payment service is not configured' }, 500);
  }

  try {
    const stripe = new Stripe(apiKey);
    const { requestId, items, shipping } = parsed.data;
    const customer = await stripe.customers.create(
      {},
      { idempotencyKey: `checkout-customer-${requestId}` },
    );
    const origin = new URL(request.url).origin;
    const session = await stripe.checkout.sessions.create(
      {
        customer: customer.id,
        billing_address_collection: 'required',
        shipping_address_collection: { allowed_countries: ['JP'] },
        shipping_options: [
          {
            shipping_rate_data: {
              type: 'fixed_amount',
              fixed_amount: { amount: shipping, currency: 'jpy' },
              display_name: 'クリックポスト等',
            },
          },
        ],
        line_items: items.map((item) => ({
          quantity: item.quantity,
          price_data: {
            currency: 'jpy',
            product_data: {
              name: item.title,
              description: `${item.type} ${item.disc}`,
            },
            unit_amount: item.unitAmount,
          },
        })),
        mode: 'payment',
        payment_method_types: ['card', 'customer_balance'],
        payment_method_options: {
          customer_balance: {
            funding_type: 'bank_transfer',
            bank_transfer: { type: 'jp_bank_transfer' },
          },
        },
        success_url: new URL(`/pafshop/thanks/#checkout=${requestId}`, origin).toString(),
        cancel_url: new URL(`/pafshop/cancel/#checkout=${requestId}`, origin).toString(),
      },
      { idempotencyKey: `checkout-session-${requestId}` },
    );

    if (!session.url) {
      throw new Error('Stripe Checkout did not return a URL');
    }
    return jsonResponse({ url: session.url }, 200);
  } catch {
    console.error('Stripe Checkout session creation failed');
    return jsonResponse({ error: 'Payment session creation failed' }, 502);
  }
}
