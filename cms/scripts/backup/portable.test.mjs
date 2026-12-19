import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { capture, restore } from './generations.mjs';
import { exportPortable } from './portable.mjs';

function setup(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'paf-export-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const [input, store, out, check] = ['input', 'store', 'out', 'check'].map(
    (key) => join(base, key),
  );
  for (const dir of [out, check, join(input, 'objects')])
    mkdirSync(dir, { recursive: true });
  writeFileSync(join(input, 'cms.sql'), 'sql');
  writeFileSync(join(input, 'objects', 'a'), 'image');
  return { base, input, store, out, check };
}
test('one independent generation includes shared objects once and excludes unrelated files', async (t) => {
  const { base, input, store, out, check } = setup(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 10) });
  const old = capture(input, store);
  t.mock.timers.tick(86400000);
  writeFileSync(join(input, 'cms.sql'), 'next');
  writeFileSync(join(input, 'objects', 'b'), 'image');
  mkdirSync(join(input, 'artifacts'));
  writeFileSync(join(input, 'artifacts', 'site'), 'generated');
  const { id } = capture(input, store);
  writeFileSync(join(store, 'unrelated'), 'private');
  t.mock.timers.tick(86400000);
  const result = await exportPortable(store, id, out);
  const path = join(out, result.filename);
  assert.equal(result.uniqueObjects, 3);
  assert.equal(result.files, 4);
  assert.equal(result.hasArtifacts, true);
  assert.notEqual(result.generationCreatedAt, result.exportedAt);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(
    createHash('sha256').update(readFileSync(path)).digest('hex'),
    result.sha256,
  );
  await assert.rejects(exportPortable(store, id, out), { code: 'EEXIST' });
  assert.deepEqual(readdirSync(out), [result.filename]);
  rmSync(store, { recursive: true });
  rmSync(input, { recursive: true });
  execFileSync('tar', ['-xf', path, '-C', check]);
  assert.deepEqual(readdirSync(check).sort(), [
    'RESTORE.txt',
    'backup.json',
    'blobs',
    'generations',
  ]);
  assert.deepEqual(readdirSync(join(check, 'generations')), [id + '.json']);
  assert.throws(() => restore(check, old.id, join(base, 'old')));
  const restored = join(base, 'restored');
  restore(check, id, restored);
  for (const [file, value] of Object.entries({
    'cms.sql': 'next',
    'objects/a': 'image',
    'objects/b': 'image',
    'artifacts/site': 'generated',
  }))
    assert.equal(readFileSync(join(restored, file), 'utf8'), value);
});
test('a broken object or an overlapping target never publishes a file', async (t) => {
  const { input, store, out } = setup(t);
  const { id } = capture(input, store);
  await assert.rejects(exportPortable(store, id, store), /overlapping_paths/);
  const sha = createHash('sha256').update('image').digest('hex');
  writeFileSync(join(store, 'blobs', sha.slice(0, 2), sha), 'broken');
  await assert.rejects(exportPortable(store, id, out), /file_mismatch/);
  assert.deepEqual(readdirSync(out), []);
  writeFileSync(join(store, 'blobs', sha.slice(0, 2), sha), 'image');
  const result = await exportPortable(store, id, out);
  assert.equal(result.hasArtifacts, false);
  assert.deepEqual(readdirSync(out), [result.filename]);
});
