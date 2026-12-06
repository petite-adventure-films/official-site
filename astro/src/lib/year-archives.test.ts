import { test, expect } from 'vitest';
import { archiveYears, publicationYear } from './year-archives';
import { newsArchivePath } from '../../../packages/content-schema/publication-paths';
test('year navigation is descending and independent of new posts and timezone offsets', () => {
  expect(
    archiveYears([
      { published: '2025/12/31' },
      { published: '2026-01-01T00:00:00.000Z' },
      { published: '2025/01/01' },
    ]),
  ).toEqual([2026, 2025]);
  expect(newsArchivePath('id', '2011-12-31T23:30:00-08:00')).toBe('/news/archive/2011/#cms-id');
  expect(() => publicationYear('unknown')).toThrow();
});
