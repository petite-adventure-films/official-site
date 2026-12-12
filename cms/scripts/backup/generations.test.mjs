import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  existsSync,
  realpathSync,
  readdirSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  capture,
  restore,
  plan,
  retention,
  verifyGeneration,
} from './generations.mjs';

function setup(t) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 12) });
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'paf-generation-')));
  t.after(() => rmSync(base, { force: true, recursive: true }));
  const input = join(base, 'input'),
    store = join(base, 'store'),
    out = join(base, 'out');
  mkdirSync(join(input, 'objects'), { recursive: true });
  writeFileSync(join(input, 'cms.sql'), 'draft1');
  writeFileSync(join(input, 'objects', 'a'), 'picture');
  return { base, input, store, out };
}
test('deduplicates content, detects draft edits, deletions and settings, restores a prior generation independently', (t) => {
  const { input, store, out } = setup(t);
  const first = capture(input, store);
  assert.equal(first.addedBytes, 13);
  assert.deepEqual(capture(input, store), {
    status: 'unchanged',
    id: first.id,
    addedBytes: 0,
  });
  t.mock.timers.tick(1000);
  writeFileSync(join(input, 'cms.sql'), 'draft2');
  assert.equal(capture(input, store).addedBytes, 6);
  t.mock.timers.tick(1000);
  mkdirSync(join(input, 'settings'));
  writeFileSync(join(input, 'settings', 'site.json'), '{}');
  assert.equal(capture(input, store).addedBytes, 2);
  t.mock.timers.tick(1000);
  rmSync(join(input, 'objects', 'a'));
  const last = capture(input, store);
  assert.equal(last.status, 'captured');
  assert.equal(last.addedBytes, 0);
  assert.equal(plan(store).rows.length, 4);
  rmSync(input, { recursive: true });
  assert.equal(verifyGeneration(store, first.id).bytes, 13);
  restore(store, first.id, out);
  assert.equal(readFileSync(join(out, 'objects', 'a'), 'utf8'), 'picture');
  assert.equal(readFileSync(join(out, 'cms.sql'), 'utf8'), 'draft1');
  assert.throws(() => restore(store, last.id, out), /destination_exists/);
  restore(store, last.id, out + '2');
  assert.equal(existsSync(join(out + '2', 'objects', 'a')), false);
  assert.equal(
    readFileSync(join(out + '2', 'settings', 'site.json'), 'utf8'),
    '{}',
  );
});
test('an interrupted copy publishes no generation and retries without copying verified blobs again', (t) => {
  const { input, store } = setup(t);
  // Fail while staging the second blob, after cms.sql has been verified.
  const prefix = createHash('sha256')
    .update('picture')
    .digest('hex')
    .slice(0, 2);
  const blocker = join(store, 'blobs', prefix);
  mkdirSync(join(store, 'blobs'), { recursive: true });
  writeFileSync(blocker, 'blocked');
  assert.throws(() => capture(input, store), /invalid_directory/);
  rmSync(blocker);
  assert.throws(() => plan(store), /empty_history/);
  assert.equal(capture(input, store).addedBytes, 7);
  assert.equal(plan(store).rows.length, 1);
});
test('corrupt data cannot be silently reused or partially restored', (t) => {
  const { input, store, out } = setup(t);
  const { id } = capture(input, store);
  const path = join(store, 'generations', id + '.json');
  const { files } = JSON.parse(readFileSync(path));
  const hash = files.at(-1).sha256;
  const blob = join(store, 'blobs', hash.slice(0, 2), hash);
  writeFileSync(blob, 'changed');
  assert.throws(() => capture(input, store), /file_mismatch/);
  assert.throws(() => verifyGeneration(store, id), /file_mismatch/);
  assert.throws(() => restore(store, id, out), /file_mismatch/);
  assert.equal(existsSync(out), false);
  assert.equal(readdirSync(store + '/generations').length, 1);
  writeFileSync(path, '{}');
  assert.throws(() => restore(store, id, out), /manifest_mismatch/);
  assert.throws(() => plan(store), /manifest_mismatch/);
});
test('rejects links, unexpected credentials, overlapping paths and missing SQL', (t) => {
  const { input, store } = setup(t);
  assert.throws(
    () => capture(input, join(input, 'store')),
    /overlapping_paths/,
  );
  writeFileSync(join(input, '.env'), 'private');
  assert.throws(() => capture(input, store), /invalid_key/);
  rmSync(join(input, '.env'));
  symlinkSync(join(input, 'cms.sql'), join(input, 'objects', 'x'));
  assert.throws(() => capture(input, store), /linked_input/);
  rmSync(join(input, 'objects', 'x'));
  rmSync(join(input, 'cms.sql'));
  assert.throws(() => capture(input, store), /missing_sql/);
});
const gen = (createdAt, key) => ({
  createdAt,
  id: createdAt,
  files: [{ sha256: key, size: 10 }],
});
test('last successful captures use JST boundaries; expired references never release shared retained content', () => {
  const snapshots = [
    gen('2020-01-01T01:00:00.000Z', 'old'),
    gen('2020-01-31T14:59:59.000Z', 'shared'),
    gen('2020-01-31T15:00:00.000Z', 'feb'),
    gen('2020-12-31T14:59:59.000Z', 'shared'),
    gen('2020-12-31T15:00:00.000Z', 'shared'),
  ];
  const r = retention(snapshots, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(
    r.rows.map((x) => x.tier),
    ['ordinary', 'month', 'month', 'year', 'year'],
  );
  assert.deepEqual(
    r.rows.map((x) => x.keep),
    [false, false, false, true, true],
  );
  assert.equal(r.retainedBlobs, 1);
  assert.equal(r.retainedBytes, 10);
});
test('anniversaries clamp leap day and apply one and five years, not fixed day counts', () => {
  const snapshots = [
    gen('2024-02-28T16:00:00.000Z', 'a'),
    gen('2024-02-28T16:00:01.000Z', 'b'),
    gen('2024-04-01T03:00:00.000Z', 'c'),
  ];
  const r = retention(snapshots, '2025-02-27T16:00:00.000Z');
  assert.equal(r.rows[0].until, '2025-02-27T16:00:00.000Z');
  assert.equal(r.rows[0].keep, false);
  assert.equal(r.rows[1].until, '2029-02-27T16:00:01.000Z');
  assert.equal(r.rows[1].keep, true);
  assert.equal(r.rows[2].until, null);
  assert.throws(
    () => retention([...snapshots].reverse(), '2026-01-01T00:00:00.000Z'),
    /invalid_chronology/,
  );
});

test('a content change confined to a deployment input produces a separate generation', (t) => {
  const { input, store, out } = setup(t);
  mkdirSync(join(input, 'artifacts'));
  const manifest = join(input, 'artifacts', 'manifest.json');
  writeFileSync(manifest, '{"version":1}');
  const first = capture(input, store);
  t.mock.timers.tick(1000);
  writeFileSync(manifest, '{"version":2}');
  const second = capture(input, store);
  assert.notEqual(first.id, second.id);
  assert.equal(second.addedBytes, 13);
  restore(store, first.id, out);
  assert.equal(
    readFileSync(join(out, 'artifacts', 'manifest.json'), 'utf8'),
    '{"version":1}',
  );
});

test('verifying a pinned generation cannot fall back to the input or the latest snapshot', (t) => {
  const { input, store, out } = setup(t);
  const first = capture(input, store);
  t.mock.timers.tick(1000);
  writeFileSync(join(input, 'cms.sql'), 'draft2');
  const second = capture(input, store);
  const path = join(store, 'generations', first.id + '.json');
  const hash = JSON.parse(readFileSync(path)).files[0].sha256;
  rmSync(join(store, 'blobs', hash.slice(0, 2), hash));
  assert.equal(verifyGeneration(store, second.id).status, 'verified');
  assert.throws(() => restore(store, first.id, out), { code: 'ENOENT' });
  assert.equal(existsSync(out), false);
  assert.throws(
    () => verifyGeneration(store, '../wrong'),
    /invalid_generation/,
  );
});
