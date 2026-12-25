import { test, expect } from '@playwright/test';

test('blog English draft survives tab changes, restoration, disabling and reload', async ({
  page,
}) => {
  await page.goto('/cms/blog/new');
  const title = page.getByRole('textbox', { name: 'タイトル', exact: true });
  await title.fill('日本語の確認');
  const setting = page.getByRole('switch', { name: /英語版/ });
  await setting.click();
  await expect(setting).toBeChecked();
  const english = page.getByRole('tab', { name: 'English' });
  await english.click();
  const enTitle = page.getByRole('textbox', { name: '英語タイトル' });
  const body = page.getByRole('textbox', { name: '英語本文' });
  const save = page.getByRole('button', { name: '英訳を下書き保存' });
  await enTitle.fill('First');
  await body.fill('Original text');
  await page.getByRole('tab', { name: '日本語' }).click();
  await expect(title).toHaveValue('日本語の確認');
  await english.click();
  await expect(body).toHaveText('Original text');
  await save.click();
  const revision = page.getByRole('button', { name: '第1版 First' });
  await expect(revision).toBeVisible();
  await enTitle.fill('Second');
  await body.fill('Edited text');
  await save.click();
  await expect(page.getByRole('button', { name: '第2版 Second' })).toBeVisible();
  await revision.click();
  await expect(page.getByRole('dialog')).toContainText('Original text');
  await page.getByRole('button', { name: 'この版を新しい下書きに復元' }).click();
  await expect(page.getByRole('button', { name: '第3版 First' })).toBeVisible();
  await expect(body).toHaveText('Original text');
  await setting.click();
  await expect(setting).not.toBeChecked();
  await expect(save).toHaveCount(0);
  await page.reload();
  await expect(title).toHaveValue('日本語の確認');
  await english.click();
  await expect(save).toHaveCount(0);
  await setting.click();
  await expect(setting).toBeChecked();
  await expect(enTitle).toHaveValue('First');
  await expect(body).toHaveText('Original text');
});
