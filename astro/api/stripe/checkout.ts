import { checkBotId } from 'botid/server';
import { checkout } from '../../worker/forms/checkout.js';

function jsonResponse(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const verification = await checkBotId({
      advancedOptions: { checkLevel: 'basic' },
    });
    if (verification.isBot) {
      return jsonResponse({ error: 'Access denied' }, 403);
    }

    return checkout(request, process.env.STRIPE_SECRET_KEY ?? '');
  },
};
