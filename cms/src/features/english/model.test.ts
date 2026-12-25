import { expect, test } from 'vitest';
import { englishHistory } from './model';

test('only translation edits count towards displayed versions, including restore references', () => {
  const row = { title: 'Title', author: 'editor', createdAt: '2026-12-25', restoredFrom: null };
  const rows = englishHistory([
    { ...row, version: 6, restoredFrom: 2 },
    { ...row, version: 3 },
    { ...row, version: 2 },
  ]);
  expect(rows.map((r) => r.number)).toEqual([3, 2, 1]);
  expect(rows[0]).toMatchObject({ version: 6, restoredNumber: 1 });
  expect(englishHistory([])).toEqual([]);
});
