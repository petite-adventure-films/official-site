import { test, expect } from '@playwright/test';
import { emptyBlogDraft } from '../src/features/blog/draft';

test('English preview stays private until explicit publication and withdrawal leaves Japanese live', async ({
  page,
  request,
}) => {
  test.setTimeout(120000);
  const slug = 'en-test-' + crypto.randomUUID();
  const article = { ...emptyBlogDraft(), title: '日本語の原文', slug, categoryId: '2879' };
  const created = await request.post('/api/contents', {
    headers: { Origin: 'http://127.0.0.1:5174' },
    data: { type: 'blog', operationId: crypto.randomUUID(), payload: article },
  });
  expect(created.ok()).toBeTruthy();
  const { id } = await created.json();
  const url = '/api/contents/' + id + '/publication';
  const accepted = await request.post(url, {
    headers: { Origin: 'http://127.0.0.1:5174' },
    data: { operationId: crypto.randomUUID(), expectedVersion: 1, expectedPublicationVersion: 0 },
  });
  expect(accepted.ok()).toBeTruthy();
  await expect
    .poll(async () => (await (await request.get(url)).json()).published, { timeout: 40000 })
    .toBe(true);
  await page.goto('/cms/blog/' + id + '/edit');
  await page.getByRole('switch', { name: /英語版/ }).click();
  await expect(page.getByRole('switch', { name: /英語版/ })).toBeChecked();
  await page.getByRole('tab', { name: 'English' }).click();
  await page.getByRole('textbox', { name: '英語タイトル' }).fill('Translated article');
  await page.getByRole('textbox', { name: '英語本文' }).fill('Private preview content');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('英訳を下書き保存').click();
  await button('英語版をプレビュー').click();
  await expect(
    page
      .frameLocator('iframe[title="英語版の下書き"]')
      .getByRole('heading', { name: 'Translated article' }),
  ).toBeVisible({ timeout: 30000 });
  const english = 'http://127.0.0.1:4327/en/' + slug + '/';
  expect((await request.get(english)).status()).toBe(404);
  await button('閉じる').click();
  page.on('dialog', async (dialog) => dialog.accept());
  await button('英語版を公開').click();
  const link = page.getByRole('link', { name: '公開中の英語版を見る' });
  await expect(link).toHaveAttribute('href', english, { timeout: 30000 });
  expect(await (await request.get(english)).text()).toContain('Private preview content');
  await button('英語版を非公開にする').click();
  await expect(link).toHaveCount(0, { timeout: 30000 });
  await expect
    .poll(async () => (await request.get(english)).status(), { timeout: 30000 })
    .toBe(404);
  expect((await request.get('http://127.0.0.1:4327/' + slug + '/')).status()).toBe(200);
});
