import test from 'node:test';
import assert from 'node:assert/strict';
import { compareInputs } from './audit-wordpress-input-delta.mjs';
import { createHash } from 'node:crypto';
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const source = {
  baseUrl: 'https://www.petiteadventurefilms.com/wp/wp-json/wp/v2',
  exportedAt: '2026-11-25T00:00:00Z',
};
const record = (id) => ({
  id,
  title: 'Example',
  content: '<p>Text</p>',
  name: String(id),
  categories: [{ term_id: 1, count: 2 }],
});
function snapshot(rows) {
  return {
    schemaVersion: 1,
    source,
    content: { blogs: rows, news: [], events: [], media: [], channels: [] },
    counts: { blogs: rows.length, news: 0, events: 0, media: 0, channels: 0 },
    taxonomies: {},
  };
}
function combined(rows) {
  return {
    schemaVersion: 'wordpress-combined-preflight/v1',
    source,
    summary: { total: rows.length },
    rows: rows.map(([id, status]) => {
      const raw = record(id);
      return { legacyId: id, type: 'blog', source: { raw, status, recordHash: hash(raw) } };
    }),
  };
}
test('distinguishes addition, update and absence without calling absence deletion', () => {
  const after = snapshot([record(2), { ...record(1), content: 'PRIVATE_SENTINEL_TEXT' }]);
  const delta = compareInputs(snapshot([record(1), record(3)]), after);
  assert.equal(delta.summary.added, 1);
  assert.equal(delta.summary.changed, 1);
  assert.equal(delta.summary.notObserved, 1);
  assert.equal(delta.rows.find((r) => r.id === 1).changedFields[0], 'content');
  assert.equal(JSON.stringify(delta).includes('PRIVATE_SENTINEL_TEXT'), false);
  assert.equal('deleted' in delta.summary, false);
});
test('separates taxonomy count metadata from content changes', () => {
  const a = snapshot([record(1)]),
    b = structuredClone(a);
  b.content.blogs[0].categories[0].count++;
  assert.equal(compareInputs(a, b).summary.metadataOnly, 1);
  b.content.blogs[0].categories[0].name = 'Renamed';
  assert.equal(compareInputs(a, b).summary.changed, 1);
});
test('detects state transitions and does not claim unobserved private records were removed', () => {
  const delta = compareInputs(
    combined([
      [1, 'publish'],
      [2, 'private'],
      [3, 'draft'],
    ]),
    snapshot([record(2)]),
  );
  assert.equal(delta.summary.stateChanged, 1);
  assert.equal(delta.summary.notCompared, 1);
  assert.equal(delta.summary.notObserved, 1);
  assert.equal(delta.rows.find((r) => r.id === 2).beforeStatus, 'private');
});
test('rejects duplicates, count mismatch, wrong origin and forged raw hash', () => {
  assert.throws(
    () => compareInputs(snapshot([record(1), record(1)]), snapshot([])),
    /duplicate_id/,
  );
  const wrong = snapshot([record(1)]);
  wrong.counts.blogs = 2;
  assert.throws(() => compareInputs(wrong, snapshot([])), /count_mismatch/);
  const foreign = snapshot([]);
  foreign.source = { ...source, baseUrl: 'https://en.petiteadventurefilms.com/wp-json/wp/v2' };
  assert.throws(() => compareInputs(foreign, snapshot([])), /invalid_origin/);
  const forged = combined([[1, 'draft']]);
  forged.rows[0].source.recordHash = '0'.repeat(64);
  assert.throws(() => compareInputs(forged, snapshot([])), /raw_hash_mismatch/);
});
test('same input is stable and does not suppress URL or attachment changes', () => {
  const a = snapshot([record(1)]);
  assert.equal(compareInputs(a, a).summary.unchanged, 1);
  const b = structuredClone(a);
  b.content.blogs[0].name = 'new';
  b.content.blogs[0].content = '<img src="new.jpg">';
  assert.deepEqual(compareInputs(a, b).rows[0].changedFields, ['content', 'name']);
});

test('CLI keeps detailed reports local, private, exclusive and stdout aggregate-only', async () => {
  const { mkdtemp, writeFile, readFile, stat, rm } = await import('node:fs/promises');
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('../../.local/', import.meta.url));
  const dir = await mkdtemp(root + 'input-delta-test-');
  const script = fileURLToPath(new URL('./audit-wordpress-input-delta.mjs', import.meta.url));
  try {
    const before = dir + '/before.json',
      after = dir + '/after.json',
      output = dir + '/result.json';
    const original = combined([[99991, 'private']]);
    original.rows[0].source.raw.title = 'PRIVATE_SENTINEL_TEXT';
    original.rows[0].source.recordHash = hash(original.rows[0].source.raw);
    await writeFile(before, JSON.stringify(original));
    await writeFile(after, JSON.stringify(original));
    const stdout = execFileSync(process.execPath, [script, before, after, output], {
      encoding: 'utf8',
    });
    assert.equal(stdout.includes('99991'), false);
    assert.equal(stdout.includes('PRIVATE_SENTINEL_TEXT'), false);
    assert.equal((await stat(output)).mode & 0o777, 0o600);
    const saved = await readFile(output, 'utf8');
    assert.equal(saved.includes('PRIVATE_SENTINEL_TEXT'), false);
    assert.throws(() =>
      execFileSync(process.execPath, [script, before, after, output], { stdio: 'pipe' }),
    );
    assert.equal(await readFile(output, 'utf8'), saved);
    assert.throws(() =>
      execFileSync(
        process.execPath,
        [script, before, after, '/tmp/paf-forbidden-delta-output.json'],
        { stdio: 'pipe' },
      ),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('compares taxonomy catalog changes separately from article changes', () => {
  const a = snapshot([record(1)]);
  a.taxonomies = { blogTags: [{ id: 2, name: 'Tag', count: 1 }] };
  const b = structuredClone(a);
  b.taxonomies.blogTags[0].count = 3;
  assert.equal(compareInputs(a, b).summary.taxonomies, 'metadataOnly');
  b.taxonomies.blogTags[0].name = 'Renamed';
  assert.equal(compareInputs(a, b).summary.taxonomies, 'changed');
  assert.equal(compareInputs(a, b).summary.changed, 0);
});

test('rejects a status label inconsistent with preserved nonpublic input', () => {
  const a = combined([[1, 'private']]);
  a.rows[0].source.raw.sourceStatus = 'draft';
  a.rows[0].source.recordHash = hash(a.rows[0].source.raw);
  assert.throws(() => compareInputs(a, snapshot([])), /raw_status_mismatch/);
});
