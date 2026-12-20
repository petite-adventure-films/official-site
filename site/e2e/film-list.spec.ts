import { expect, test } from '@playwright/test';
import { FILMS } from '../src/constants/film_info';

test('映画一覧でチラシと作品情報を並べ、キーボードで詳細を開ける', async ({ page }, testInfo) => {
  await page.goto('/films/');
  const cards = page.locator('a.film-card');
  await expect(cards.locator('h3')).toHaveText(FILMS.map((film) => film.title));
  for (const [index, film] of FILMS.entries()) {
    const card = cards.nth(index);
    await expect(card).toHaveAttribute('href', '/films/' + film.film_id + '/');
    const poster = card.locator('img');
    await poster.scrollIntoViewIfNeeded();
    await poster.evaluate((img: HTMLImageElement) => img.decode());
    const title = (await card.locator('h3').boundingBox())!;
    const image = (await poster.boundingBox())!;
    expect(image.x + image.width).toBeLessThan(title.x);
    expect(Math.abs(title.y - image.y)).toBeLessThan(2);
    const ratio = await poster.evaluate(
      (img: HTMLImageElement) => img.naturalHeight / img.naturalWidth,
    );
    expect(Math.abs(image.height - image.width * ratio)).toBeLessThan(2);
  }
  await page.screenshot({ path: testInfo.outputPath('film-list.png'), fullPage: true });
  await cards.first().press('Tab');
  await expect(cards.nth(1)).toBeFocused();
  await expect(cards.nth(1)).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/films/' + FILMS[1].film_id + '/');
});

test('幅320pxで文字を拡大しても映画の情報がはみ出さない', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/films/');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const cards = page.locator('a.film-card');
  await expect(cards).toHaveCount(FILMS.length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(
    await cards.evaluateAll((nodes) =>
      nodes.every(
        (node) =>
          node.scrollWidth <= node.clientWidth &&
          node.getBoundingClientRect().right <= window.innerWidth,
      ),
    ),
  ).toBe(true);
});
