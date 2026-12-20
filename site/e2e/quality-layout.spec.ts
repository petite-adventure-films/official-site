import { expect, test } from '@playwright/test';

test('320px top page fits the viewport', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('[data-home-motion-toggle]')).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    viewport: innerWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  await info.attach('layout', {
    body: JSON.stringify(dimensions),
    contentType: 'application/json',
  });
  await page.screenshot({ path: info.outputPath('top-320.png'), fullPage: true });
  expect(dimensions.viewport).toBe(320);
  expect(dimensions.scroll).toBeLessThanOrEqual(320);
});

test('73号棟の年と写真の選択・通知がキーボード操作に追従する', async ({ page }) => {
  await page.goto('/takahatadai73/');
  // SSR markup is visible before the client:load event handlers are attached.
  await expect(page.locator('astro-island[component-url*="GoodbyeGallery"]')).not.toHaveAttribute(
    'ssr',
  );
  const first = page.getByRole('tab', { name: '2013', exact: true });
  const middle = page.getByRole('tab', { name: '2014', exact: true });
  const last = page.getByRole('tab', { name: '2015', exact: true });
  await first.focus();
  for (const [key, target] of [
    ['ArrowRight', middle],
    ['ArrowLeft', first],
    ['End', last],
    ['Home', first],
    ['ArrowLeft', last],
    ['ArrowLeft', middle],
  ] as const) {
    await page.keyboard.press(key);
    await expect(target).toBeFocused();
    await expect(target).toHaveAttribute('aria-selected', 'true');
  }
  await page.getByRole('button', { name: /^9\s*📷/ }).click();
  const gallery = page.getByRole('region', { name: '2014年9月14日の73号棟解体写真' });
  const next = gallery.getByRole('button', { name: '次の画像' });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  await expect(gallery.getByRole('img')).toHaveCount(1);
  await expect(gallery.getByRole('img')).toHaveAttribute('alt', /14日 2$/);
  await expect(gallery.getByRole('status')).toContainText('2枚目');
});
