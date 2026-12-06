import { expect, test } from '@playwright/test';
import { emptyBlogDraft } from '../src/features/blog/draft';

test('opens a resolved imported link in a separate tab while preserving the editable source and original URL', async ({ page, request, context }) => {
  const original = 'https://www.petiteadventurefilms.com/synthetic-private-target/';
  const save = async (title: string, linked = false) => {
    const payload = { ...emptyBlogDraft(), title, body: { schemaVersion: 2, doc: {
      type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: linked ? '別の非公開記事' : '移動先の本文',
        ...(linked ? { marks: [{ type: 'link', attrs: { href: original } }] } : {}) }] }],
    } } };
    const response = await request.post('/api/contents', { headers: { Origin: 'http://127.0.0.1:5174' },
      data: { type: 'blog', operationId: crypto.randomUUID(), payload } });
    expect(response.status()).toBe(201); return response.json();
  };
  const target = await save('合成の移動先'), source = await save('合成の移動元', true);
  // The API's provenance/auth checks are covered by isolated Worker tests.
  await context.route('**/api/wordpress-links/open?**', route => {
    expect(new URL(route.request().url()).searchParams.get('url')).toBe(original);
    return route.fulfill({ status: 302, headers: { Location: `/cms/blog/${target.id}/edit` } });
  });
  await page.goto(`/cms/blog/${source.id}/edit`);
  const body = page.getByRole('textbox', { name: '本文', exact: true });
  const link = body.getByText('別の非公開記事', { exact: true });
  await link.click();
  expect(context.pages()).toHaveLength(1);
  const popupPromise = context.waitForEvent('page');
  await link.click({ modifiers: ['ControlOrMeta'] });
  const popup = await popupPromise;
  await expect(popup.getByRole('textbox', { name: 'タイトル', exact: true })).toHaveValue('合成の移動先');
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await popup.close();
  await link.click();
  await page.keyboard.press('ArrowLeft');
  const keyboardPopupPromise = context.waitForEvent('page');
  await page.keyboard.press('ControlOrMeta+Enter');
  const keyboardPopup = await keyboardPopupPromise;
  await expect(keyboardPopup).toHaveURL(new RegExp(`/cms/blog/${target.id}/edit$`));
  await keyboardPopup.close();
  await expect(page).toHaveURL(new RegExp(`/cms/blog/${source.id}/edit$`));
  expect((await (await request.get(`/api/contents/${source.id}`)).json()).payload).toEqual(source.payload);
  await expect(body.locator('a')).toHaveAttribute('href', original);
  await page.screenshot({ path: 'test-results/private-links-editor.png', fullPage: true });
});
