import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Dedicated headless processes on CI; no connection to a user's browser profile.
export default defineConfig({
  ...base,
  projects: (['firefox', 'webkit'] as const).flatMap((browserName) => [
    {
      name: `${browserName}-desktop`,
      use: { browserName, viewport: { width: 1280, height: 900 } },
    },
    {
      name: `${browserName}-mobile`,
      use: { browserName, viewport: { width: 320, height: 800 }, hasTouch: true },
    },
  ]),
});
