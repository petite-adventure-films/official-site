import { expect, test } from '@playwright/test';

// API呼び出しを禁止し、決済・実送信を伴わない画面操作だけを検証する。
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
});

test('product tabs expose their panels and support keyboard navigation', async ({ page }) => {
  await page.goto('/pafshop/goodbye_ur/');
  const tabs = page.getByRole('tablist', { name: '商品情報' }).getByRole('tab');
  for (let index = 0; index < 3; index++) {
    const id = await tabs.nth(index).getAttribute('aria-controls');
    const tabId = await tabs.nth(index).getAttribute('id');
    if (!id || !tabId) throw new Error('Tab/panel IDs are required');
    await expect(page.locator(`#${id}`)).toHaveAttribute('role', 'tabpanel');
    await expect(page.locator(`#${id}`)).toHaveAttribute('aria-labelledby', tabId);
  }
  await tabs.first().focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.last()).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: '制作クレジット' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(tabs.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(tabs.first()).toBeFocused();
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.first()).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
});

test('cart updates quantities, shipping and removal without checkout', async ({ page }) => {
  await page.goto('/pafshop/otome_house/');
  await page.getByRole('combobox', { name: '一般 DVDの数量', exact: true }).selectOption('1');
  await page.getByRole('button', { name: 'カートに入れる' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'カートを見る' }).click();
  const quantity = page.getByRole('combobox', { name: '乙女ハウス 一般 DVDの数量' });
  await expect(quantity).toHaveValue('1');
  await expect(page.locator('dl')).toContainText('￥1,300');
  await quantity.selectOption('3');
  await expect(page.locator('dl')).toContainText('送料￥0');
  await page.reload();
  await expect(quantity).toHaveValue('3');
  await quantity.selectOption('0');
  await expect(page.getByText('カートに商品がありません')).toBeVisible();
});

test('contact errors are associated with fields and confirmation remains editable', async ({
  page,
}) => {
  await page.goto('/contact/');
  const email = page.getByLabel('メールアドレス', { exact: true });
  await expect(page.locator('main input[type="email"]')).toHaveCount(1);
  await expect(page.getByLabel('名前', { exact: true })).toHaveAttribute('autocomplete', 'name');
  await expect(email).toHaveAttribute('autocomplete', 'email');
  await email.fill('invalid');
  await email.blur();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(email).toHaveAccessibleDescription('メールアドレスの形式が正しくありません');
  await page.getByLabel('名前', { exact: true }).fill('画面確認');
  await email.fill('review@example.com');
  await page.getByLabel('お問い合わせ内容').fill('ローカル画面確認。送信しません。');
  await expect(email).toHaveAttribute('aria-invalid', 'false');
  await expect(email).not.toHaveAttribute('aria-describedby');
  await page.getByRole('button', { name: '内容を確認する' }).click();
  await expect(page.getByRole('button', { name: '送信する' })).toBeVisible();
  await page.getByRole('button', { name: '内容を編集する' }).click();
  await expect(email).toBeEnabled();
  await expect(email).toHaveValue('review@example.com');
  await email.fill('edited@example.com');
  await page.getByRole('button', { name: '内容を確認する' }).click();
  await expect(email).toBeDisabled();
  await expect(email).toHaveValue('edited@example.com');
  await expect(page.getByLabel('お問い合わせ内容')).toHaveValue('ローカル画面確認。送信しません。');
});

test('商品情報の選択色とフォーカスはキーボード操作に追従する', async ({ page }, info) => {
  if (info.project.name === 'chromium-mobile')
    await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/pafshop/goodbye_ur/');
  const list = page.getByRole('tablist', { name: '商品情報' });
  const tabs = list.getByRole('tab');
  await tabs.first().focus();
  for (const index of [1, 2, 0]) {
    await page.keyboard.press('ArrowRight');
    await expect(tabs.nth(index)).toBeFocused();
    await expect(tabs.nth(index)).toHaveCSS('outline-style', 'solid');
    await expect(tabs.nth(index)).toHaveAttribute('aria-selected', 'true');
    const ratios = await tabs.evaluateAll((buttons) => {
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable');
      const luminance = (color: string) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (channel) => {
          const c = channel / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      return buttons.map((button) => {
        const style = getComputedStyle(button);
        return (luminance(style.backgroundColor) + 0.05) / (luminance(style.color) + 0.05);
      });
    });
    for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(4.5);
    if (index === 1) {
      console.log('SHOP contrast', ratios);
      await list.screenshot({ path: info.outputPath('tabs.png') });
    }
  }
});

test('DVDとブルーレイの構成を同じ用語の説明として順番に伝える', async ({ page }, info) => {
  if (info.project.name === 'chromium-mobile')
    await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/pafshop/my_indian_diary/');
  const specs = page.locator('main dl').first();
  const group = specs.locator(':scope > div').first();
  await expect(group.locator(':scope > dt')).toHaveText('構成');
  await expect(group.locator(':scope > dd')).toHaveText(['DVD2枚組', 'ブルーレイ1枚組']);
  await expect(group.getByRole('term')).toHaveCount(1);
  await expect(group.getByRole('definition')).toHaveCount(2);
  console.log('SHOP structure', await group.ariaSnapshot());
  await specs.screenshot({ path: info.outputPath('disc.png') });
});

test('共有の定義リストは用語に続けて説明を直接配置する', async ({ page }) => {
  for (const path of [
    '/pafshop/goodbye_ur/',
    '/system-requirements/',
    '/specified-commercial-transaction-law/',
    '/takahatadai73/',
  ]) {
    await page.goto(path);
    const groups = page.locator('main dl > div:has(> dt)');
    expect(await groups.count(), path).toBeGreaterThan(0);
    const invalid = await groups.evaluateAll(
      (items) =>
        items.filter(
          (item) =>
            !/^DT( DD)+$/.test(Array.from(item.children, (child) => child.tagName).join(' ')),
        ).length,
    );
    expect(invalid, path).toBe(0);
  }
});
