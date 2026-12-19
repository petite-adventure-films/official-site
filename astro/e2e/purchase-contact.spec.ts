import { expect, test } from '@playwright/test';

test('contact failure keeps values and allows an edited retry', async ({ page }, info) => {
  // The static CI preview has no hosted BotID challenge endpoint. Stub only
  // its client challenge; contact responses below remain controlled by the test.
  await page.route('**/149e9513-01fa-4fb0-aad4-566afd725d1b/**/c.js*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'window.V_C.push({b: 1, d: 0});',
    }),
  );
  const requests: unknown[] = [];
  const ids: string[] = [];
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: "window.turnstile={render(_,o){o.callback('fixture');return '1'},remove(){}};",
    }),
  );
  await page.route('**/api/contact', async (route) => {
    ids.push(route.request().headers()['x-submission-id']);
    requests.push(route.request().postDataJSON());
    if (requests.length === 2)
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Fallback</p>' });
    await route.fulfill({
      status: requests.length <= 2 ? 502 : 200,
      json: { success: requests.length > 2 },
    });
  });
  await page.goto('/contact/');
  await page.getByLabel('名前', { exact: true }).fill('画面検証');
  const email = page.getByLabel('メールアドレス', { exact: true });
  await email.fill('before@example.com');
  await page.getByLabel('お問い合わせ内容').fill('実送信しない検証です。');
  await page.getByRole('button', { name: '内容を確認する' }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page).toHaveURL(/\/contact\/$/);
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(email).toHaveValue('before@example.com');
  await expect(page.getByLabel('お問い合わせ内容')).toHaveValue('実送信しない検証です。');
  await page.screenshot({ path: info.outputPath('purchase-contact-failure.png'), fullPage: true });
  await page.getByRole('button', { name: 'もう一度送信する' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await expect(page.getByRole('button', { name: 'もう一度送信する' })).toBeEnabled();
  await page.getByRole('button', { name: '内容を編集する' }).click();
  await email.fill('after@example.com');
  await page.getByRole('button', { name: '内容を確認する' }).click();
  await page.getByRole('button', { name: '送信する', exact: true }).click();
  await expect(page).toHaveURL(/\/contact\/thanks\/$/);
  expect(ids[0]).toMatch(/^[a-f0-9-]{36}$/);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
  expect(requests).toEqual([
    { name: '画面検証', email: 'before@example.com', message: '実送信しない検証です。' },
    { name: '画面検証', email: 'before@example.com', message: '実送信しない検証です。' },
    { name: '画面検証', email: 'after@example.com', message: '実送信しない検証です。' },
  ]);
});

test('Indian Diary uses general DVD and Blu-ray prices without support promotion', async ({
  page,
}, info) => {
  await page.route('**/api/**', (route) => route.abort());
  for (const path of ['/films/my_indian_diary/', '/pafshop/my_indian_diary/']) {
    await page.goto(path);
    await expect(page.locator('main')).not.toContainText('新作応援');
    await expect(page.locator('main')).not.toContainText('次回作のエンドクレジット');
  }
  const quantities = page.getByRole('combobox');
  await expect(quantities).toHaveCount(4);
  await expect(quantities.nth(0)).toHaveAccessibleName('一般 DVDの数量');
  await expect(quantities.nth(1)).toHaveAccessibleName('一般 ブルーレイの数量');
  await expect(quantities.nth(0).locator('..')).toContainText('¥3,000');
  await expect(quantities.nth(1).locator('..')).toContainText('¥5,000');
  await quantities.nth(1).selectOption('1');
  await page.screenshot({ path: info.outputPath('purchase-contact-prices.png'), fullPage: true });
  await page.getByRole('button', { name: 'カートに入れる' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'カートを見る' }).click();
  await expect(page.locator('main dl')).toContainText('￥5,000');
  await expect(page.getByRole('button', { name: '注文する' })).toBeEnabled();
});

test('stored retired support price cannot proceed to checkout', async ({ page }, info) => {
  let checkoutCalls = 0;
  await page.route('**/api/stripe/checkout', async (route) => {
    checkoutCalls++;
    await route.abort();
  });
  await page.goto('/pafshop/cart/');
  await page.evaluate(() => {
    sessionStorage.setItem(
      'basket',
      JSON.stringify([
        {
          name: 'my_indian_diary',
          title: 'インド日記',
          type: '新作応援',
          disc: 'DVD',
          amount: 5000,
          unit: 1,
        },
        {
          name: 'otome_house',
          title: '乙女ハウス',
          type: '一般',
          disc: 'DVD',
          amount: 1000,
          unit: 1,
        },
      ]),
    );
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('販売内容が変更されています');
  await expect(page.getByRole('button', { name: '注文する' })).toBeDisabled();
  await page.screenshot({
    path: info.outputPath('purchase-contact-retired-cart.png'),
    fullPage: true,
  });
  await page.getByRole('combobox', { name: 'インド日記 新作応援 DVDの数量' }).selectOption('0');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '注文する' })).toBeEnabled();
  await page.reload();
  await expect(page.locator('main')).not.toContainText('新作応援');
  expect(checkoutCalls).toBe(0);
});

test('only a matching checkout return clears the basket, once', async ({ page }) => {
  await page.route('**/149e9513-01fa-4fb0-aad4-566afd725d1b/**/c.js*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: 'window.V_C.push({b: 1, d: 0});',
    }),
  );
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: "window.turnstile={render(_,o){o.callback('fixture');return '1'},remove(){}};",
    }),
  );
  let cancel = true;
  await page.route('**/api/stripe/checkout', async (route) => {
    const { requestId } = route.request().postDataJSON();
    await route.fulfill({
      json: { url: `/pafshop/${cancel ? 'cancel' : 'thanks'}/#checkout=${requestId}` },
    });
  });
  await page.goto('/pafshop/cart/');
  const fillCart = () =>
    page.evaluate(() =>
      sessionStorage.setItem(
        'basket',
        JSON.stringify([
          {
            name: 'my_indian_diary',
            title: 'インド日記',
            type: '一般',
            disc: 'DVD',
            amount: 3000,
            unit: 1,
          },
        ]),
      ),
    );
  const basket = () => page.evaluate(() => sessionStorage.getItem('basket'));
  await fillCart();
  await page.goto('/pafshop/thanks/');
  expect(await basket()).not.toBeNull();
  const order = async () => {
    await page.goto('/pafshop/cart/');
    await page.getByRole('button', { name: '注文する' }).click();
  };
  await order();
  await expect(page).toHaveURL(/\/cancel\/#checkout=.+/);
  expect(await basket()).not.toBeNull();
  cancel = false;
  await order();
  await expect(page).toHaveURL(/\/thanks\/#checkout=.+/);
  await expect.poll(basket).toBeNull();
  await fillCart();
  await page.reload();
  expect(await basket()).not.toBeNull();
});
