import { expect, test } from '@playwright/test';

test('旧記事の装飾画像と埋め込み由来のフラグメントを保全する', async ({ page }) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === 'http://127.0.0.1:4325'
      ? route.continue()
      : route.abort(),
  );
  await page.goto('/20170430_kosaten/');
  await expect(page.locator('img[src$="/cleardot.gif"]')).toHaveAttribute('alt', '');
  await expect(page.locator('a[href^="https://coubic.com/kosaten/245"]').first()).toBeAttached();
  await page.goto('/column_20181031/#fbPhotoSnowliftCaption');
  const captions = page.locator('span.fbPhotosPhotoCaption');
  await expect(captions.first()).toHaveId('fbPhotoSnowliftCaption');
  await expect(page.locator('#fbPhotoSnowliftCaption')).toHaveCount(1);
  await expect(captions.nth(1)).toBeAttached();
  await page.goto('/news/archive/2020/#tweet-text');
  await expect(page.locator('#tweet-text')).toHaveCount(1);
  await expect(page.locator('#news-12408 #tweet-text')).toBeAttached();
  await expect(page.locator('#news-12227')).toBeAttached();
});

test('掲載PDFの原題・副題と紹介見出しを併記して旧リンクを保つ', async ({ page }) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === 'http://127.0.0.1:4325'
      ? route.continue()
      : route.abort(),
  );
  for (const [id, title, headline, sub, pdf] of [
    [
      '5231',
      '「乙女ハウス」の取り組みと映画が紹介されました',
      '「乙女ハウス」困窮問う',
      '横浜にあった女性用シェアハウス、映画に',
      '2014/02/images.pdf',
    ],
    [
      '5241',
      '山形ドキュメンタリー映画祭、審査員が語る『さようならUR』',
      'それぞれの視点(5)',
      '最も重要な集いの場',
      '2011/11/re1.pdf',
    ],
    [
      '5244',
      '山形国際ドキュメンタリー映画祭を振り返る連載「それぞれの視点」に執筆',
      'それぞれの視点(1)',
      '国内外の監督から刺激',
      '2011/11/photo.pdf',
    ],
  ]) {
    await page.goto('/media/' + id + '/');
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.locator('main h3').filter({ hasText: headline })).toContainText(sub);
    await expect(page.getByRole('link', { name: '別タブで開く' })).toHaveAttribute(
      'href',
      'https://www.petiteadventurefilms.com/wp/wp-content/uploads/' + pdf,
    );
  }
});
