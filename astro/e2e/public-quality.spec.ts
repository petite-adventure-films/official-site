import { test, expect } from '@playwright/test';

// Run against fixture pages only. This inventory is not a conformance assertion.
const axePath = process.env.PAF_AXE_PATH;
test('inventory public templates at desktop and reflow widths', async ({ page }, info) => {
  test.skip(!axePath, 'Set PAF_AXE_PATH to a local axe.min.js for the manual audit');
  if (!axePath) return;
  test.setTimeout(240_000);
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return url.origin === 'http://127.0.0.1:4325' && !url.pathname.startsWith('/api/')
      ? route.continue()
      : route.abort();
  });
  const mobile = info.project.name.endsWith('-mobile');
  if (mobile) await page.setViewportSize({ width: 320, height: 800 });
  for (const path of [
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
    '/pafshop/cart/',
    '/contact/',
  ]) {
    const response = await page.goto(path);
    expect.soft(response?.status(), path).toBe(200);
    await page.addScriptTag({ path: axePath });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const result = await page.evaluate(async () => {
      const engine = (
        window as unknown as {
          axe: {
            run: (options: object) => Promise<{
              violations: {
                id: string;
                nodes: { target: string[]; failureSummary: string }[];
              }[];
              incomplete: { id: string }[];
            }>;
          };
        }
      ).axe;
      const report = await engine.run({
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      return {
        width: innerWidth,
        scroll: document.documentElement.scrollWidth,
        violations: report.violations.map((v) => [
          v.id,
          v.nodes.length,
          v.nodes[0].target,
          v.nodes[0].failureSummary,
        ]),
        pending: report.incomplete.map((v) => v.id),
      };
    });
    console.log('PAF-AUDIT ' + JSON.stringify({ path, ...result }));
    await info.attach(path + ' audit', {
      body: JSON.stringify({ path, ...result }, null, 2),
      contentType: 'application/json',
    });
    await page.screenshot({
      path: info.outputPath(path.replaceAll('/', '-') + '.png'),
      fullPage: true,
    });
  }
});
