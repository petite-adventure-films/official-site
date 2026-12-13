import { expect, test } from '@playwright/test';

for (const path of ['/four-walling/', '/workshop/', '/films/goodbye_ur/', '/pafshop/goodbye_ur/']) {
  test(`${path} ギャラリーの表示画像と選択状態が一致する`, async ({ page }) => {
    await page.goto(path);
    const gallery = page.locator('.gallery-widget');
    const slides = gallery.locator('[data-gallery-item]');
    const selectors = gallery.getByRole('button', { name: /^画像\d+$/ });
    const count = await slides.count();
    expect(count).toBeGreaterThan(1);

    const checkSelection = async (index: number) => {
      await expect(gallery.locator('[data-gallery-item][aria-hidden="false"]')).toHaveCount(1);
      await expect(slides.nth(index)).toHaveAttribute('aria-hidden', 'false');
      await expect(slides.nth(index)).toHaveCSS('opacity', '1');
      await expect(gallery.getByRole('button', { pressed: true })).toHaveCount(1);
      await expect(selectors.nth(index)).toHaveAttribute('aria-pressed', 'true');
      if (path === '/four-walling/' || path === '/workshop/') {
        await expect(gallery.getByRole('img')).toHaveCount(1);
      }
    };

    await checkSelection(0);
    await gallery.getByRole('button', { name: '前の画像' }).click();
    await checkSelection(count - 1);
    await gallery.getByRole('button', { name: '次の画像' }).click();
    await checkSelection(0);
    await selectors.nth(1).focus();
    await page.keyboard.press('Enter');
    await checkSelection(1);
  });
}

test('gallery targets select the intended slide at their edges', async ({ page }, info) => {
  if (info.project.name.endsWith('-mobile'))
    await page.setViewportSize({ width: 320, height: 800 });
  for (const path of [
    '/four-walling/',
    '/workshop/',
    '/films/goodbye_ur/',
    '/pafshop/goodbye_ur/',
  ]) {
    await page.goto(path);
    const buttons = page.locator('[data-bullet]');
    expect(await buttons.count()).toBeGreaterThan(1);
    for (const button of await buttons.all()) {
      await expect(button).toHaveCSS('width', '24px');
      await expect(button).toHaveCSS('height', '24px');
    }
    const first = buttons.first();
    const second = buttons.nth(1);
    expect(await second.evaluate((el) => getComputedStyle(el, '::before').width)).toBe('8px');
    const edge = { position: { x: 1, y: 12 } };
    if (info.project.name.endsWith('-mobile')) await second.tap(edge);
    else await second.click(edge);
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await first.click({ position: { x: 22, y: 12 } });
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await first.focus();
    await page.keyboard.press('Tab');
    await expect(second).toBeFocused();
    await expect(second).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Enter');
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    if (path === '/films/goodbye_ur/') {
      await buttons
        .first()
        .locator('..')
        .screenshot({ path: info.outputPath('targets.png') });
    }
  }
});

test('73号棟の年表と陳述書のPDFをキーボードで開いて戻れる', async ({ page }, info) => {
  if (info.project.name.endsWith('-mobile'))
    await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/takahatadai73/');
  await page.locator('[data-tkhd73-toggle-timeline]').click();
  await expect(page.locator('[data-tkhd73-timeline-detail]:not([open])')).toHaveCount(0);
  const links = page.locator('a[data-pdf-viewer]');
  expect(await links.count()).toBeGreaterThan(3);
  const small = await page.locator('details a, a[data-pdf-viewer]').evaluateAll((items) =>
    items
      .filter((item) => {
        const box = item.getBoundingClientRect();
        return box.width < 24 || box.height < 24;
      })
      .map((item) => item.textContent),
  );
  expect(small).toEqual([]);
  const pdfLinks = [page.locator('details a[data-pdf-viewer]').first(), links.last()];
  for (const [index, link] of pdfLinks.entries()) {
    await link.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    const title = await link.getAttribute('data-pdf-viewer-title');
    if (!title) throw new Error('Missing PDF title');
    await expect(dialog).toHaveAccessibleName(title + 'のPDF');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(link).toBeFocused();
    await expect(link).toHaveCSS('outline-style', 'solid');
    await page.screenshot({ path: info.outputPath(`pdf-return-${String(index)}.png`) });
  }
});

test('73号棟の解体写真は選択した画像で停止し、キーボードで移動できる', async ({ page }, info) => {
  if (info.project.name.endsWith('-mobile'))
    await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/takahatadai73/');
  await page.clock.install();
  const year = page.getByRole('tab', { name: '2014', exact: true });
  await year.focus();
  await page.keyboard.press('Enter');
  await expect(year).toHaveAttribute('aria-selected', 'true');
  await expect(year).toHaveCSS('outline-style', 'solid');
  const month = page.getByRole('button', { name: /^9\s*📷/ });
  await month.focus();
  await page.keyboard.press('Space');
  await expect(month).toHaveAttribute('aria-pressed', 'true');
  const gallery = page.getByRole('region', { name: '2014年9月14日の73号棟解体写真' });
  const active = gallery.locator('[data-carousel-item][data-active="true"] img');
  await expect(active).toHaveAttribute('alt', /14日 1$/);
  await page.clock.fastForward(6000);
  await expect(active).toHaveAttribute('alt', /14日 1$/);
  const next = gallery.getByRole('button', { name: '次の画像' });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(next).toHaveCSS('outline-style', 'solid');
  await expect(active).toHaveAttribute('alt', /14日 2$/);
  await page.clock.fastForward(6000);
  await expect(active).toHaveAttribute('alt', /14日 2$/);
  await gallery.getByRole('button', { name: '前の画像' }).focus();
  await page.keyboard.press('Enter');
  await expect(active).toHaveAttribute('alt', /14日 1$/);
  const flags = page.locator('article h1 > span');
  await expect(flags).toHaveCount(2);
  for (const flag of await flags.all()) {
    const lines = await flag.evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        (el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) /
        parseFloat(style.lineHeight)
      );
    });
    expect(lines).toBeCloseTo(1, 1);
  }
  await page.locator('article h1').screenshot({ path: info.outputPath('flag.png') });
  await page
    .getByRole('tablist', { name: '解体写真の年' })
    .locator('..')
    .screenshot({ path: info.outputPath('gallery.png') });
});
