import { expect, test } from 'vitest';
import { pageFor } from './page';
import { reviewSamples } from './review-blog';

test('normal release retains the old site and exposes no alternate', () => {
  const page = pageFor('/blog/', new Set());
  expect(page.pair).toBeUndefined();
  expect(page.languageSwitch).toMatchObject({
    label: 'EN',
    attrs: {
      href: 'https://en.petiteadventurefilms.com/',
      target: '_blank',
      rel: 'noopener noreferrer',
    },
  });
  expect(page.nav('events')).toEqual({ href: '/events/', label: '上映会･イベント' });
});
test('removal updates navigation, fallback labels and alternates together', () => {
  const paths = new Set(['/', '/blog/', '/events/']);
  const before = pageFor('/en/events/', paths);
  expect(before.nav('events')).toEqual({ href: '/en/events/', label: 'Screenings & Events' });
  expect(before.languageSwitch).toEqual({ label: '日本語', attrs: { href: '/events/' } });
  paths.delete('/events/');
  const after = pageFor('/events/', paths);
  expect(after.pair).toBeUndefined();
  expect(after.languageSwitch).toEqual({ label: '英語版トップへ', attrs: { href: '/en/' } });
  const home = pageFor('/en/', paths);
  expect(home.nav('events')).toEqual({ href: '/events/', label: 'Screenings & Events (JP)' });
  expect(home.nav('blog')).toEqual({ href: '/en/blog/', label: 'BLOG' });
  expect(home.link('/contact/', home.t.footer.contact)).toEqual({
    href: '/contact/',
    label: 'Contact us (JP)',
  });
});
test('review copy uses the same destination and suffix as navigation', () => {
  const paths = new Set(['/']);
  expect(reviewSamples(paths)[0].content).toContain(
    'href="/films/brian_and_co/">Brian &amp; Co. (JP)',
  );
  paths.add('/films/brian_and_co/');
  expect(reviewSamples(paths)[0].content).toContain(
    'href="/en/films/brian_and_co/">Brian &amp; Co.</a>',
  );
});
test('encoded slugs and paths without trailing slash resolve to the same pair', () => {
  const paths = new Set(['/', '/記事/']);
  expect(pageFor('/en/' + encodeURIComponent('記事'), paths).languageSwitch.attrs.href).toBe(
    '/記事/',
  );
  expect(pageFor('/記事/', paths).languageSwitch.attrs.href).toBe('/en/記事/');
  expect(pageFor('/%zz/', paths).pair).toBeUndefined();
});
