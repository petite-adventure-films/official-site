import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('バックアップ作成・再訪・失敗・再試行・取得・期限切れ', async ({ page }) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { user: { email: 'editor@example.com' }, backups: true } }),
  );
  let state = 'empty',
    posts = 0;
  let unavailable = false;
  await page.route('**/api/backups', (route) => {
    if (route.request().method() === 'POST') {
      posts++;
      state = 'preparing';
    }
    if (unavailable) return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    return route.fulfill({
      json:
        state === 'ready'
          ? {
              state,
              id: 'example',
              dataAt: '2026-12-13T00:00:00Z',
              createdAt: '2026-12-13T01:15:00Z',
              expiresAt: new Date(Date.now() + 60000).toISOString(),
              bytes: 2168240128,
            }
          : { state, lastCreatedAt: null },
    });
  });
  await page.route('**/api/backups/example/download', (route) =>
    route.fulfill({
      contentType: 'application/x-tar',
      headers: { 'Content-Disposition': 'attachment; filename="example.tar"' },
      body: 'fixture',
    }),
  );
  await page.goto('/cms/backups');
  await expect(page.getByRole('link', { name: 'バックアップ', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(6);
  await page.getByRole('button', { name: 'バックアップを作成' }).click();
  await expect(page.getByRole('status')).toContainText('作成しています');
  await page.reload();
  await expect(page.getByRole('status')).toContainText('作成しています');
  state = 'failed';
  await page.getByRole('button', { name: 'もう一度作成' }).click({ timeout: 10000 });
  await expect(page.getByRole('status')).toContainText('作成しています');
  state = 'ready';
  await expect(page.getByRole('status')).toContainText('ダウンロードできます', { timeout: 10000 });
  await expect(page.getByText('2026/12/13 09:00（日本時間）')).toBeVisible();
  await expect(page.getByText('2026/12/13 10:15（日本時間）')).toBeVisible();
  await page.screenshot({ path: 'test-results/backup-ready.png' });
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: /ダウンロード（2.17 GB）/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('example.tar');
  expect(await readFile(await file.path(), 'utf8')).toBe('fixture');
  state = 'expired';
  await page.reload();
  await expect(page.getByRole('status')).toContainText('期限が切れました');
  await expect(page.getByRole('link', { name: /ダウンロード/ })).toHaveCount(0);
  unavailable = true;
  await page.getByRole('button', { name: '新しく作成' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  unavailable = false;
  await page.getByRole('button', { name: '状態を確認' }).click();
  await expect(page.getByRole('status')).toContainText('作成しています');
  expect(posts).toBe(3);
});

test('未接続の環境で作成ボタンを表示しない', async ({ page }) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({ json: { user: { email: 'editor@example.com' } } }),
  );
  await page.goto('/cms/backups');
  await expect(page.getByRole('alert')).toContainText('利用できません');
  await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(5);
  await expect(page.getByRole('button')).toHaveCount(0);
});
