import { expect, test } from '@playwright/test';

test('background motion can be stopped and resumed with the keyboard', async ({ page }) => {
  await page.goto('/');
  const toggle = page.locator('[data-home-motion-toggle]');
  const videos = page.locator('[data-home-background-video], [data-home-hero-video]');
  await toggle.focus();
  // Autoplay may be blocked by the browser. Start it explicitly if needed.
  if ((await toggle.textContent())?.includes('再生')) await toggle.press('Space');
  await expect(toggle).toHaveText('背景動画を停止');
  await toggle.press('Space');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveCSS('outline-style', 'solid');
  await expect(toggle).toHaveText('背景動画を再生');
  expect(
    await videos.evaluateAll((items) => items.every((item) => (item as HTMLVideoElement).paused)),
  ).toBe(true);
  await toggle.press('Space');
  await expect(toggle).toHaveText('背景動画を停止');
});

test('reduced motion suppresses autoplay on first visit and reload', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  for (let visit = 0; visit < 2; visit++) {
    const toggle = page.locator('[data-home-motion-toggle]');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveText('背景動画を再生');
    expect(
      await page
        .locator('video')
        .evaluateAll((items) => items.every((item) => item.paused && item.currentTime === 0)),
    ).toBe(true);
    if (visit === 0) await page.reload();
  }
});

test('navigation exposes a disclosure and returns focus on Escape', async ({ page }) => {
  for (const path of ['/', '/events/']) {
    await page.goto(path);
    const toggle = page.locator('#nav-toggle');
    await expect(toggle).not.toHaveAttribute('aria-haspopup');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#nav-menu a').first().focus();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#nav-menu')).toBeHidden();
  }
});
