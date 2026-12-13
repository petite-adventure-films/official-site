import { test, expect } from '@playwright/test';
import sharp from 'sharp';

const paths = [
  '/',
  '/news/',
  '/events/',
  '/blog/',
  '/media/',
  '/channel/',
  '/films/goodbye_ur/',
  '/workshop/',
  '/four-walling/',
  '/takahatadai73/',
  '/pafshop/',
  '/pafshop/goodbye_ur/',
  '/pafshop/my_indian_diary/',
  '/pafshop/cart/',
  '/contact/',
];

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === 'http://127.0.0.1:4325' && !url.pathname.startsWith('/api/')
      ? route.continue()
      : route.abort();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('inventory text spacing and doubled root text size', async ({ page }, info) => {
  test.setTimeout(240_000);
  for (const path of paths) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const base = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize),
    );
    for (const mode of ['spacing', 'text-size'] as const) {
      const style = await page.addStyleTag({
        content:
          mode === 'spacing'
            ? '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } p { margin-bottom: 2em !important; }'
            : `html { font-size: ${String(base * 2)}px !important; }`,
      });
      const result = await page.evaluate(() => ({
        viewport: innerWidth,
        height: document.documentElement.scrollHeight,
        overflowing: Array.from(document.querySelectorAll('main *'))
          .filter((el) => el.getBoundingClientRect().right > innerWidth + 1)
          .slice(0, 10)
          .map((el) => ({
            tag: el.tagName,
            class: el.className,
            text: el.textContent.trim().slice(0, 60),
          })),
        scroll: document.documentElement.scrollWidth,
        clipped: Array.from(document.querySelectorAll('main *'))
          .filter((el) => {
            const css = getComputedStyle(el);
            return (
              el.clientWidth > 0 &&
              el.textContent.trim() &&
              ((['hidden', 'clip'].includes(css.overflowX) &&
                el.scrollWidth > el.clientWidth + 1) ||
                (['hidden', 'clip'].includes(css.overflowY) &&
                  el.scrollHeight > el.clientHeight + 1))
            );
          })
          .slice(0, 20)
          .map((el) => ({ tag: el.tagName, text: el.textContent.trim().slice(0, 80) })),
      }));
      console.log(
        'PAF-REFLOW ' + JSON.stringify({ path, mode, project: info.project.name, ...result }),
      );
      await info.attach(`${path} ${mode}`, {
        body: JSON.stringify(result),
        contentType: 'application/json',
      });
      if (result.scroll > result.viewport || result.clipped.length) {
        await page.screenshot({
          path: info.outputPath(`remaining-${mode}-${path.replaceAll('/', '-')}.png`),
          // Very long pages exceed the browser screenshot dimension limit.
          fullPage: result.height < 16000,
        });
      }
      await style.evaluate((el: HTMLStyleElement) => {
        el.remove();
      });
    }
  }
});

// Conservative lower bounds across each text box's rendered background pixels.
// A low result needs glyph-level review; it is not by itself a WCAG failure.
test('sample photographic backgrounds behind 73 text', async ({ page }, info) => {
  await page.goto('/takahatadai73/');
  await page.evaluate(() => document.fonts.ready);
  const candidates = page.locator('article p').filter({ hasText: /\S/ });
  const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = (rgb: number[]) =>
    0.2126 * linear(rgb[0] / 255) + 0.7152 * linear(rgb[1] / 255) + 0.0722 * linear(rgb[2] / 255);
  let sampled = 0;
  for (const el of await candidates.all()) {
    if (sampled >= 8) break;
    if (!(await el.isVisible())) continue;
    // Exclude borders and mixed child text colors from this single-color sample.
    if (
      !(await el.evaluate((node) => {
        const css = getComputedStyle(node);
        return (
          ['borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'].every(
            (key) =>
              parseFloat(
                css.getPropertyValue(key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())),
              ) === 0,
          ) &&
          Array.from(node.querySelectorAll('*')).every(
            (child) => getComputedStyle(child).color === css.color,
          )
        );
      }))
    )
      continue;
    await el.scrollIntoViewIfNeeded();
    const data = await el.evaluate((node) => {
      const style = getComputedStyle(node);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.fillStyle = style.color;
      ctx.fillRect(0, 0, 1, 1);
      return {
        text: node.textContent.trim().slice(0, 80),
        color: Array.from(ctx.getImageData(0, 0, 1, 1).data),
        size: style.fontSize,
      };
    });
    await el.screenshot({ path: info.outputPath(`remaining-contrast-${String(sampled)}.png`) });
    await el.evaluate((node) => {
      node.setAttribute('data-audit-hide-text', '');
    });
    const style = await page.addStyleTag({
      content:
        '[data-audit-hide-text], [data-audit-hide-text] * { color: transparent !important; text-shadow: none !important; }',
    });
    const pixels = await sharp(await el.screenshot())
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    await style.evaluate((node: HTMLStyleElement) => {
      node.remove();
    });
    await el.evaluate((node) => {
      node.removeAttribute('data-audit-hide-text');
    });
    const fg = luminance(data.color);
    let minimum = 21;
    for (let i = 0; i < pixels.data.length; i += pixels.info.channels) {
      const bg = luminance(Array.from(pixels.data.subarray(i, i + 3)));
      minimum = Math.min(minimum, (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05));
    }
    console.log('PAF-CONTRAST ' + JSON.stringify({ ...data, minimum, project: info.project.name }));
    sampled++;
  }
  expect(sampled).toBeGreaterThan(0);
});
