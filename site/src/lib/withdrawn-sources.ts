import { readFileSync } from 'node:fs';
// Supplied only by a verified CMS release manifest, never query parameters.
export function withdrawnSourceIds(): Set<number> {
  const file = process.env.CMS_BLOG_RELEASE_SNAPSHOT;
  if (!file) return new Set();
  const input: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!input || typeof input !== 'object') throw Error('invalid_withdrawn_sources');
  const values: unknown = 'withdrawn' in input ? input.withdrawn : [];
  if (!Array.isArray(values)) throw Error('invalid_withdrawn_sources');
  const ids = new Set<number>();
  for (const value of values as unknown[]) {
    if (!value || typeof value !== 'object' || !('sourceId' in value))
      throw Error('invalid_withdrawn_sources');
    const id = value.sourceId;
    if (id === null) continue;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)
      throw Error('invalid_withdrawn_sources');
    ids.add(id);
  }
  return ids;
}
