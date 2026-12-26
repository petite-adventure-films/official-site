// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { publicationPrerenderer } from './scripts/publication-prerenderer.mjs';
import { numberedListRedirects } from './scripts/write-numbered-list-redirects.mjs';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const site = process.env.CMS_SITE_ORIGIN || 'https://www.petiteadventurefilms.com';
/** @type {string[]} */
const publicationPages = [];

export default defineConfig({
  output: 'static',
  i18n: { locales: ['ja', 'en'], defaultLocale: 'ja', routing: { prefixDefaultLocale: false } },
  site,
  integrations: [
    react(),
    process.env.PAF_PUBLICATION_PLAN
      ? publicationPrerenderer(process.env.PAF_PUBLICATION_PLAN, site, publicationPages)
      : numberedListRedirects(),
    sitemap({
      customPages: publicationPages,
      filter: (page) => {
        const pathname = new URL(page).pathname;
        if (pathname.startsWith('/en/')) return false; // Review pages are not indexable.
        return ![
          '/404.html',
          '/contact/error/',
          '/contact/thanks/',
          '/pafshop/cancel/',
          '/pafshop/cart/',
          '/pafshop/error/',
          '/pafshop/thanks/',
        ].includes(pathname);
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, 'src'),
        '@components': path.resolve(__dirname, 'src/components'),
        '@layouts': path.resolve(__dirname, 'src/layouts'),
        '@styles': path.resolve(__dirname, 'src/styles'),
        '@assets': path.resolve(__dirname, 'src/assets'),
      },
    },
  },
});
