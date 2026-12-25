import { test, expect } from '@playwright/test';

test('English preview stays out of the normal release', async ({ page, request }) => {
  test.skip(process.env.PAF_EN_REVIEW === '1');
  await page.goto('/blog/');
  await expect(page.locator('footer a[href="https://en.petiteadventurefilms.com/"]')).toHaveCount(
    1,
  );
  await expect(page.locator('link[hreflang]')).toHaveCount(0);
  expect((await request.get('/en/')).status()).toBe(404);
});

test('English review: browse translated posts, return to the original and handle missing translations', async ({
  page,
  request,
}) => {
  test.skip(process.env.PAF_EN_REVIEW !== '1');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/en/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('button', { name: 'Play background video' })).toBeVisible();
  await page.getByRole('link', { name: '📝 BLOG' }).click();
  await expect(page).toHaveURL(/\/en\/blog\/$/);
  await expect(page.locator('main li h3')).toHaveCount(2);
  await page.getByRole('link', { name: /starting a new blog/i }).click();
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
    'href',
    /\/en\/new_blog_started\/$/,
  );
  await expect(page.locator('link[hreflang=ja]')).toHaveAttribute(
    'href',
    'https://www.petiteadventurefilms.com/new_blog_started/',
  );
  await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
  await page.getByRole('link', { name: /日本語/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.locator('link[hreflang=en]')).toHaveAttribute(
    'href',
    /\/en\/new_blog_started\/$/,
  );
  await page.goto('/events/');
  await expect(page.locator('link[hreflang]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /英語版トップへ/ })).toHaveAttribute('href', '/en/');
  expect((await request.get('/en/events/')).status()).toBe(404);
});
