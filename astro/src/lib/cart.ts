import { PRODUCTS_DVD } from '../constants/products_dvd.js';

export type BasketItem = {
  name: string;
  title: string;
  type: string;
  amount: number;
  disc: string;
  unit: number;
};

export const BASKET_STORAGE_KEY = 'basket';
export const BASKET_CHANGED_EVENT = 'paf:basket-changed';

function isBasketItem(value: unknown): value is BasketItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.name === 'string' &&
    typeof item.title === 'string' &&
    typeof item.type === 'string' &&
    typeof item.amount === 'number' &&
    Number.isFinite(item.amount) &&
    typeof item.disc === 'string' &&
    Number.isInteger(item.unit) &&
    (item.unit as number) > 0 &&
    (item.unit as number) <= 10
  );
}

export function parseBasket(value: string | null): BasketItem[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter(isBasketItem) : [];
  } catch {
    return [];
  }
}

export function mergeBasket(current: BasketItem[], additions: BasketItem[]): BasketItem[] {
  const next = [...current];
  for (const item of additions.filter((candidate) => candidate.unit > 0)) {
    const index = next.findIndex(
      (candidate) =>
        candidate.name === item.name &&
        candidate.type === item.type &&
        candidate.disc === item.disc,
    );
    if (index >= 0) next[index] = item;
    else next.push(item);
  }
  return next;
}

export function basketTotals(items: BasketItem[]) {
  const subtotal = items.reduce((sum, item) => sum + item.amount * item.unit, 0);
  return { subtotal, shipping: subtotal >= 3000 || subtotal === 0 ? 0 : 300 };
}

// A browser return only identifies the basket. Payment status comes from the webhook.
const PENDING = 'paf:pending-checkout';

export function rememberCheckout(requestId: string, items: BasketItem[]) {
  sessionStorage.setItem(PENDING, JSON.stringify({ requestId, items }));
}

export function finishCheckout(hash: string, outcome: 'success' | 'cancel') {
  const requestId = new URLSearchParams(hash.slice(1)).get('checkout');
  const raw = sessionStorage.getItem(PENDING);
  if (!requestId || !raw) return;
  let pending: unknown;
  try {
    pending = JSON.parse(raw);
  } catch {
    return;
  }
  if (
    !pending ||
    typeof pending !== 'object' ||
    !('requestId' in pending) ||
    pending.requestId !== requestId
  )
    return;
  sessionStorage.removeItem(PENDING);
  if (outcome !== 'success' || !('items' in pending) || !Array.isArray(pending.items)) return;
  const current = parseBasket(sessionStorage.getItem(BASKET_STORAGE_KEY));
  if (!current.length || JSON.stringify(current) !== JSON.stringify(pending.items)) return;
  sessionStorage.removeItem(BASKET_STORAGE_KEY);
  notifyBasketChanged();
}

export function notifyBasketChanged() {
  sessionStorage.removeItem(PENDING);
  window.dispatchEvent(new Event(BASKET_CHANGED_EVENT));
}

// Stored baskets may outlive a price or product variant. Require a fresh selection.
export function isCurrentBasketItem(item: BasketItem): boolean {
  return PRODUCTS_DVD.some(
    (product) =>
      product.name === item.name &&
      product.prices.some(
        (price) =>
          price.type === item.type &&
          price.disc.includes(item.disc) &&
          price.amount === item.amount,
      ),
  );
}
