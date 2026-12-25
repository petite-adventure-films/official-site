import { expect, test } from 'vitest';
import { englishPosts, languageLinks, type Translation } from './routes';
import type { Blog } from '@/types/blog';

const source: Blog = {
  id: 1,
  name: 'sample',
  title: '原文',
  published: '2026/12/25',
  categories: [],
  film_tags: false,
  thumbnail: false,
  isRecommended: false,
  isWorkshopReport: false,
};
const translation: Translation = { id: 1, title: 'Story', content: 'Text', status: 'published' };

test('only a live source with a complete published translation can appear', () => {
  expect(englishPosts([], [translation])).toEqual([]);
  expect(englishPosts([source], [])).toEqual([]);
  expect(englishPosts([source], [{ ...translation, status: 'draft' }])).toEqual([]);
  expect(englishPosts([source], [{ ...translation, content: '  ' }])).toEqual([]);
  expect(englishPosts([source], [{ ...translation, id: 2 }])).toEqual([]);
  expect(englishPosts([source], [translation])[0]).toMatchObject({
    name: 'sample',
    title: 'Story',
    content: 'Text',
  });
  expect(source.title).toBe('原文');
});

test('alternates are reciprocal only for translated routes', () => {
  const paths = new Set(['/', '/sample/']);
  for (const ja of paths) {
    const en = '/en' + ja;
    expect(languageLinks(ja, paths)).toMatchObject({ target: en, pair: { ja, en } });
    expect(languageLinks(en, paths)).toMatchObject({ target: ja, pair: { ja, en } });
  }
  expect(languageLinks('/english/', paths)).toMatchObject({
    english: false,
    pair: undefined,
    target: '/en/',
  });
  expect(languageLinks('/sample/', new Set()).pair).toBeUndefined();
});
