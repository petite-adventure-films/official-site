/// <reference types="astro/client" />
type Widget = {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
};
let loading: Promise<Widget> | undefined;
function loadWidget() {
  if (!loading) {
    loading = new Promise<Widget>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      const timeout = setTimeout(() => {
        reject(new Error('Turnstile load timeout'));
      }, 15000);
      script.onload = () => {
        clearTimeout(timeout);
        resolve((window as unknown as { turnstile: Widget }).turnstile);
      };
      script.onerror = () => {
        clearTimeout(timeout);
        reject(new Error('Turnstile unavailable'));
      };
      document.head.append(script);
    }).catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  }
  return loading;
}
// Use an invisible widget. The existing Vercel deployment keeps its own BotID protection.
export async function challenge(action: 'contact' | 'checkout'): Promise<Record<string, string>> {
  const key: unknown = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY;
  if (typeof key !== 'string' || !key) return {};
  const widget = await loadWidget();
  const element = document.createElement('div');
  document.body.append(element);
  let id: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const token = await new Promise<string>((resolve, reject) => {
      const fail = () => {
        reject(new Error('Turnstile verification failed'));
      };
      timer = setTimeout(fail, 60000);
      id = widget.render(element, {
        sitekey: key,
        action,
        callback: resolve,
        'error-callback': fail,
        'timeout-callback': fail,
        retry: 'never',
      });
    });
    return { 'X-Turnstile-Token': token };
  } finally {
    clearTimeout(timer);
    if (id) widget.remove(id);
    element.remove();
  }
}
