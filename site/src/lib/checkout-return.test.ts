import { beforeEach, expect, it } from 'vitest';
import { BASKET_STORAGE_KEY, rememberCheckout, finishCheckout, notifyBasketChanged } from './cart';

const items = [
  { name: 'otome_house', title: '乙女ハウス', type: '一般', amount: 1000, disc: 'DVD', unit: 1 },
];
const basket = () => sessionStorage.getItem(BASKET_STORAGE_KEY);
beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(BASKET_STORAGE_KEY, JSON.stringify(items));
  rememberCheckout('first', items);
});
it('keeps direct visits and stale links harmless and consumes a matching return once', () => {
  for (const hash of ['', '#checkout=other']) {
    finishCheckout(hash, 'success');
    expect(basket()).toBe(JSON.stringify(items));
  }
  finishCheckout('#checkout=first', 'success');
  expect(basket()).toBeNull();
  sessionStorage.setItem(BASKET_STORAGE_KEY, JSON.stringify(items));
  finishCheckout('#checkout=first', 'success');
  expect(basket()).toBe(JSON.stringify(items));
});
it('preserves cancelled and subsequently edited baskets', () => {
  finishCheckout('#checkout=first', 'cancel');
  finishCheckout('#checkout=first', 'success');
  expect(basket()).toBe(JSON.stringify(items));
  rememberCheckout('second', items);
  notifyBasketChanged();
  finishCheckout('#checkout=second', 'success');
  expect(basket()).toBe(JSON.stringify(items));
});
it('does not clear different items even on a matching return', () => {
  const changed = JSON.stringify([{ ...items[0], unit: 2 }]);
  sessionStorage.setItem(BASKET_STORAGE_KEY, changed);
  finishCheckout('#checkout=first', 'success');
  expect(basket()).toBe(changed);
});
