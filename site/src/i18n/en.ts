import type { ja } from './ja';

export const en = {
  navigation: {
    '': 'HOME',
    news: 'News',
    events: 'Screenings & Events',
    films: 'Films',
    channel: 'Channel',
    media: 'Media Coverage',
    director: 'Director',
    'four-walling': 'Host a Screening',
    workshop: 'Filmmaking Workshops',
    blog: 'BLOG',
    pafshop: 'SHOP',
  },
  description:
    'Independent documentaries, screenings and filmmaking workshops by director Yumiko Hayakawa.',
  intro:
    'We make independent films about issues that rarely make the headlines. We approach them from fresh angles, taking creative risks to tell stories the mainstream media often miss.',
  footer: {
    'specified-commercial-transaction-law': 'Legal notice',
    'copyrights-disclaimers': 'Terms of use',
    'gathering-the-personal-information': 'Personal information',
    'privacy-policy': 'Privacy policy',
    'system-requirements': 'Browser requirements',
    contact: 'Contact us',
  },
  menu: 'MENU',
  main: 'Main content',
  breadcrumb: 'Breadcrumb',
  more: 'VIEW MORE',
  siteName: 'Independent Documentary Films',
  x: 'X (Yumiko Hayakawa)',
  youtube: 'YouTube (Petite Adventure Films)',
  switchLanguage: '日本語',
  switchHome: '日本語版トップへ',
  originalSuffix: ' (JP)',
  locale: 'en_US',
  language: 'en',
  imageAlt: (title: string) => title,
  openingLines: ['Our small', 'adventures', 'can change', 'the world.'],
  video: "People passing by on the streets of India. Excerpt from 'My Indian Diary'.",
  play: 'Play background video',
  pause: 'Pause background video',
  modal: { watch: 'Watch the full opening film (1:15) ▶', title: 'Opening film', close: 'Close' },
} satisfies typeof ja;

export const archiveDescription = 'Notes on documentary filmmaking by Yumiko Hayakawa.';
