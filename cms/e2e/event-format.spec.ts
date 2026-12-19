import { expect, test } from '@playwright/test';

test('online alone clears the venue error and only one format is selected', async ({ page }) => {
  await page.goto('/cms/events/new');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const venue = page.getByRole('textbox', { name: '会場名', exact: true });
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('形式の確認');
  await page.getByRole('textbox', { name: '開催日', exact: true }).fill('2027/01/10');
  await button('公開').click();
  await page.getByRole('dialog').getByRole('button', { name: '公開する' }).click();
  await expect(page.getByRole('alert').filter({ hasText: '会場名を入力してください。' })).toBeVisible();
  await button('オンライン').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(venue).toHaveCount(0);
  await button('オンライン').click();
  await expect(button('オンライン')).toHaveAttribute('aria-pressed', 'true');
  await button('保存').click();
  await expect(page.getByRole('status')).toHaveText('保存済み');
  await page.reload();
  await expect(button('オンライン')).toHaveAttribute('aria-pressed', 'true');
  await button('両方').click();
  await expect(venue).toHaveAttribute('aria-required', 'true');
  await expect(button('オンライン')).toHaveAttribute('aria-pressed', 'false');
  await button('会場開催').click();
  await button('会場開催').click();
  await expect(button('会場開催')).toHaveAttribute('aria-pressed', 'true');
});
