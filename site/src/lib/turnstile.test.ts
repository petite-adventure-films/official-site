import { expect, it, vi, afterEach } from 'vitest';
import { challenge } from './turnstile';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it.each(['contact', 'checkout'] as const)('blocks %s without a site key', async (action) => {
  vi.stubEnv('PUBLIC_TURNSTILE_SITE_KEY', '');
  await expect(challenge(action)).rejects.toThrow('Turnstile site key unavailable');
  expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull();
});
it('requests a fresh token for every submission and removes each widget', async () => {
  vi.stubEnv('PUBLIC_TURNSTILE_SITE_KEY', 'test-key');
  const remove = vi.fn();
  let count = 0;
  vi.stubGlobal('turnstile', {
    remove,
    render: (_: HTMLElement, options: { callback: (s: string) => void; action: string }) => {
      const id = String(++count);
      options.callback(options.action + id);
      return id;
    },
  });
  const token = challenge('contact');
  const script = document.querySelector('script[src*="challenges.cloudflare.com"]');
  expect(script).toBeTruthy();
  script?.dispatchEvent(new Event('load'));
  expect(await token).toEqual({ 'X-Turnstile-Token': 'contact1' });
  expect(await challenge('checkout')).toEqual({ 'X-Turnstile-Token': 'checkout2' });
  expect(remove.mock.calls).toEqual([['1'], ['2']]);
  script?.remove();
});
