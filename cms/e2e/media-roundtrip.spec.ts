import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

test('representative media survive browser registration, retry, reload and isolated publication', async ({
  page,
  request,
}) => {
  test.setTimeout(180000);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByRole('textbox', { name, exact: true });
  await page.goto('/cms/blog/new');
  const prefix = 'media-' + Date.now();
  await field('タイトル').fill(prefix);
  await button('雑木林コラム').click();
  const body = field('本文');
  await body.fill('再試行後も残る本文');
  await body.press('End');
  await body.press('Enter');
  const alpha = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 2400;
    c.height = 1200;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#225599';
    ctx.fillRect(0, 0, 800, 1200);
    ctx.globalAlpha = 0.5;
    ctx.fillRect(800, 0, 800, 1200);
    return c.toDataURL().split(',')[1];
  });
  const files = [
    { name: 'alpha.png', mimeType: 'image/png', buffer: Buffer.from(alpha, 'base64') },
    {
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
      buffer: await readFile('../astro/src/assets/images/films/goodbye_ur_thumbnail.jpg'),
    },
    {
      name: 'guide.pdf',
      mimeType: 'application/pdf',
      buffer: await readFile('../astro/public/assets/documents/takahatadai73/statement_1.pdf'),
    },
  ];
  const hashes: string[] = [];
  for (const [i, file] of files.entries()) {
    if (i) await body.locator('p').last().click();
    await button(i === 2 ? 'PDF' : '画像').click();
    const start = Date.now();
    await page.getByLabel('登録するファイル').setInputFiles({ ...file, name: prefix + file.name });
    if (!i) {
      await page.route(
        '**/api/media/*/complete',
        (route) => route.fulfill({ status: 503, json: { error: 'unavailable' } }),
        { times: 1 },
      );
      await button('登録').click();
      await expect(page.getByRole('alert')).toContainText('登録できません');
      // The modal hides the editor from the accessibility tree until it closes.
      await expect(page.locator('.cms-body-editor')).toContainText('再試行後も残る本文');
    }
    const done = page.waitForResponse((r) => r.url().endsWith('/complete'));
    await button('登録').click();
    const response = await done;
    expect(response.ok()).toBeTruthy();
    const asset = await response.json();
    hashes.push(asset.original.sha256);
    console.log('media571', file.name, file.buffer.length, asset.original.sizeBytes, Date.now() - start);
    const results = await (
      await request.get(
        '/api/media?kind=' + (i === 2 ? 'document' : 'image') + '&q=' + prefix + file.name.split('.')[0],
      )
    ).json();
    expect(results.items.map((v: { id: string }) => v.id)).toEqual([asset.id]);
    await field(i === 2 ? 'リンク文字列' : '代替テキスト').fill(file.name);
    await button('挿入').click();
    await expect(body).toContainText('再試行後も残る本文');
  }
  await expect(page.getByRole('status')).toHaveText('保存済み');
  await page.reload();
  await expect(body).toContainText('再試行後も残る本文');
  await expect(body.locator('img')).toHaveCount(2);
  await expect(body.getByRole('link', { name: 'guide.pdf' })).toBeVisible();
  await button('公開').click();
  await page.getByRole('dialog').getByRole('button', { name: '公開する', exact: true }).click();
  const link = page.getByRole('link', { name: '公開ページを見る' });
  await expect(link).toBeVisible({ timeout: 90000 });
  const url = new URL((await link.getAttribute('href'))!);
  expect(url.hostname).toBe('127.0.0.1');
  await page.goto(url.href);
  for (const [i, file] of files.entries()) {
    const item = page.locator('main').getByRole(i === 2 ? 'link' : 'img', { name: file.name, exact: true });
    await expect(item).toBeVisible();
    const src = await item.getAttribute(i === 2 ? 'href' : 'src');
    const target = new URL(src!, url);
    expect(target.origin).toBe(url.origin);
    const res = await request.get(target.href);
    expect(res.ok()).toBeTruthy();
    expect(
      createHash('sha256')
        .update(await res.body())
        .digest('hex'),
    ).toBe(hashes[i]);
    if (i === 0) {
      const pixels = await item.evaluate(async (el: HTMLImageElement) => {
        await el.decode();
        const c = document.createElement('canvas');
        c.width = el.naturalWidth;
        c.height = el.naturalHeight;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(el, 0, 0);
        return [c.width, c.height, ...[100, 640, 1200].map((x) => ctx.getImageData(x, 100, 1, 1).data[3])];
      });
      expect(pixels).toEqual([1280, 640, 255, 128, 0]);
    }
  }
});
