import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { auditRestoredMedia } from './audit-restored-media.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'paf-restore-'));
  const file = join(root, 'copy.db');
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  db.exec(`
    CREATE TABLE media_uploads(id TEXT PRIMARY KEY, asset_json TEXT);
    CREATE TABLE wordpress_media_objects(asset_id TEXT, sha256 TEXT, state TEXT);
    CREATE TABLE hosted_staging_jobs(publication_media_json TEXT,operation_id TEXT,attempt INTEGER);
    CREATE TABLE publication_media(asset_id TEXT, sha256 TEXT, display_sha256 TEXT,operation_id TEXT,attempt INTEGER);
    CREATE TABLE publication_operations(state TEXT, payload TEXT, draft_snapshot TEXT);
    INSERT INTO publication_operations VALUES ('ready', '{"assetId":"public"}', '{"assetId":"private"}');
    CREATE TABLE content_drafts(payload TEXT);
    CREATE TABLE protected_drafts(payload TEXT);
    CREATE TABLE publication_revisions(payload TEXT);
    INSERT INTO media_uploads VALUES ('unfinished', NULL);
    INSERT INTO content_drafts VALUES ('{"attrs":{"assetId":"private","sources":[{"assetId":"public"}]}}');
    INSERT INTO protected_drafts VALUES ('{"coverAssetId":"private"}');
    INSERT INTO publication_revisions VALUES ('{"attachmentAssetIds":["public"]}');
  `);
  function object(folder, bytes) {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const storageKey =
      folder + '/' + sha256.slice(0, 2) + '/' + sha256 + '.webp';
    const path = join(root, storageKey);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
    return {
      sha256,
      sizeBytes: bytes.length,
      storageKey,
      mimeType: 'image/webp',
    };
  }
  const original = object('originals', 'source');
  const display = { ...object('renditions', 'view'), purpose: 'display' };
  const add = db.prepare('INSERT INTO media_uploads VALUES (?,?)');
  add.run('private', JSON.stringify({ id: 'private', original }));
  add.run(
    'public',
    JSON.stringify({ id: 'public', original, renditions: [display] }),
  );
  db.prepare('INSERT INTO publication_media VALUES (?,?,?,1,1)').run(
    'public',
    original.sha256,
    display.sha256,
  );
  db.prepare('INSERT INTO hosted_staging_jobs VALUES (?,1,1)').run(
    JSON.stringify([
      {
        id: 'public',
        extension: 'webp',
        sizeBytes: original.sizeBytes,
        sha256: original.sha256,
      },
    ]),
  );
  db.prepare('INSERT INTO wordpress_media_objects VALUES (?,?,?)').run(
    'private',
    original.sha256,
    'confirmed',
  );
  return {
    db,
    audit: (id) => auditRestoredMedia(file, root, id),
    path: join(root, display.storageKey),
  };
}

test('counts shared files once without merging public and private registrations', (t) => {
  const { audit } = fixture(t);
  assert.deepEqual(audit(), {
    confirmed: 2,
    unfinished: 1,
    renditions: 1,
    files: 2,
    bytes: 10,
    wordpress: 1,
    grants: 1,
    displayGrants: 1,
    jobReferences: 1,
    references: {
      content_drafts: 2,
      protected_drafts: 1,
      publication_revisions: 1,
      pending: 2,
    },
  });
});

test('detects same-size corruption, truncation and loss of a legacy display file', (t) => {
  const { audit, path } = fixture(t);
  writeFileSync(path, 'oops');
  assert.throws(audit, /hash_mismatch/);
  writeFileSync(path, 'x');
  assert.throws(audit, /size_mismatch/);
  rmSync(path);
  assert.throws(audit, { code: 'ENOENT' });
});

for (const [change, error] of [
  [
    'UPDATE publication_operations SET draft_snapshot=\'{"assetId":"gone"}\'',
    /missing_registered_asset/,
  ],
  [
    'UPDATE protected_drafts SET payload=\'{"assetId":"unfinished"}\'',
    /missing_registered_asset/,
  ],
  [
    'UPDATE publication_revisions SET payload=\'{"attachmentAssetIds":["gone"]}\'',
    /missing_registered_asset/,
  ],
  [
    'UPDATE content_drafts SET payload=\'{"sources":[{"assetId":"gone"}]}\'',
    /missing_registered_asset/,
  ],
  ["UPDATE publication_media SET asset_id='private'", /grant_job_mismatch/],
  [
    "UPDATE publication_media SET display_sha256='changed'",
    /display_grant_mismatch/,
  ],
  ["UPDATE publication_media SET sha256='changed'", /grant_hash_mismatch/],
  [
    "UPDATE wordpress_media_objects SET sha256='changed'",
    /wordpress_hash_mismatch/,
  ],
  [
    'UPDATE hosted_staging_jobs SET publication_media_json=\'[{"id":"public"}]\'',
    /job_media_mismatch/,
  ],
  [
    "UPDATE media_uploads SET asset_json=json_set(asset_json,'$.original.storageKey','../other') WHERE id='public'",
    /invalid_storage_key/,
  ],
]) {
  test(
    'rejects ' + change.split(' ')[1] + ' inconsistency: ' + error.source,
    (t) => {
      const { db, audit } = fixture(t);
      db.exec(change);
      assert.throws(audit, error);
    },
  );
}

test('traces shared objects across all retained versions without authorizing deletion', (t) => {
  const { db, audit } = fixture(t);
  db.exec(`
    ALTER TABLE content_drafts ADD COLUMN id TEXT DEFAULT 'draft';
    ALTER TABLE protected_drafts ADD COLUMN id TEXT DEFAULT 'snapshot';
    ALTER TABLE protected_drafts ADD COLUMN content_id TEXT DEFAULT 'draft';
    ALTER TABLE publication_operations ADD COLUMN id TEXT DEFAULT 'pending';
    ALTER TABLE publication_revisions ADD COLUMN id TEXT DEFAULT 'old';
    ALTER TABLE publication_revisions ADD COLUMN content_id TEXT DEFAULT 'draft';
    INSERT INTO publication_revisions VALUES ('{"assetId":"private"}','current','draft');
    CREATE TABLE publication_state(content_id,revision_id);
    INSERT INTO publication_state VALUES ('draft','current');
    CREATE TABLE publication_withdrawals(content_id);
    CREATE TABLE wordpress_media_routes(path,source_url);
    INSERT INTO wordpress_media_routes VALUES ('/legacy','source');
    CREATE VIEW wordpress_current_media_sources AS SELECT 'source' AS source_url,sha256 FROM wordpress_media_objects;
  `);
  const { uses, registrations, deletionAllowed } = audit('public').protection;
  assert.equal(deletionAllowed, false);
  assert.deepEqual(registrations.sort(), ['private', 'public']);
  assert.deepEqual(
    uses
      .filter((u) => u.table === 'publication_revisions')
      .map((u) => u.live)
      .sort(),
    [0, 1],
  );
  assert.ok(uses.some((u) => u.path === '/legacy' && u.assetId === 'private'));
  for (const table of [
    'content_drafts',
    'protected_drafts',
    'publication_media',
    'hosted_staging_jobs',
  ])
    assert.ok(uses.some((u) => u.table === table));
  assert.equal(uses.filter((u) => u.id === 'pending').length, 2);
  db.exec("INSERT INTO publication_withdrawals VALUES ('draft')");
  assert.ok(!audit('public').protection.uses.some((u) => u.live));
  assert.throws(() => audit('unfinished'), /missing_registered_asset/);
});
