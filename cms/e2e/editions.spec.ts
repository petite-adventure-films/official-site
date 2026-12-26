import { test, expect } from '@playwright/test';
test.use({ baseURL: 'http://127.0.0.1:8788' });
test.skip(
  process.env.CMS_EDITION_E2E !== '1',
  'Run against the isolated local edition preview',
);
test('English-only blog, automatic save, preview, release and withdraw', async ({
  page,
}) => {
  await page.goto('/cms/blog/new');
  await page.getByRole('tab', { name: /英語/ }).click();
  await page.getByRole('button', { name: '英語で書く' }).click();
  await page.getByLabel('英語タイトル').fill('English only');
  await page.getByRole('textbox', { name: '英語本文' }).fill('Body text');
  await page.getByText('雑木林コラム', { exact: true }).click();
  await page.getByRole('button', { name: 'プレビュー' }).click();
  await expect(page.frameLocator('iframe').locator('body')).toContainText(
    'Body text',
  );
  await page.getByText('閉じる').click();
  await page.getByRole('button', { name: '公開', exact: true }).click();
  await page.getByRole('button', { name: '公開する' }).click();
  await expect(page.getByRole('tab', { name: /英語/ })).toContainText('公開中');
  await page.reload();
  await expect(page.getByRole('tab', { name: /日本語/ })).toContainText(
    '未作成',
  );
  await page.getByRole('button', { name: '公開停止' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '公開停止' })
    .click();
  await expect(page.getByRole('tab', { name: /英語/ })).toContainText('下書き');
});
