import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import {
  mediaTypes,
  maxMediaBytes,
} from '../../packages/content-schema/media-policy.ts';

const extensions = new Map(Object.entries(mediaTypes));

function check(condition, code) {
  if (!condition) throw new Error(code);
}

// Only read a trusted, offline restore. Never copy objects from the live bucket
// to fill gaps: a missing object must fail the check.
export function auditRestoredMedia(database, directory) {
  const root = realpathSync(directory);
  const db = new DatabaseSync(database, { readOnly: true });
  const totals = {
    confirmed: 0,
    unfinished: 0,
    renditions: 0,
    files: 0,
    bytes: 0,
    wordpress: 0,
    grants: 0,
    displayGrants: 0,
    jobReferences: 0,
    references: {},
  };
  const files = new Map();
  const assets = new Map();
  function verify(part, display) {
    const ext = extensions.get(part.mimeType);
    const hash = part.sha256;
    check(
      typeof hash === 'string' &&
        ext &&
        (!display || ext === 'webp') &&
        /^[a-f0-9]{64}$/.test(hash),
      'invalid_identity',
    );
    const key =
      (display ? 'renditions/' : 'originals/') +
      hash.slice(0, 2) +
      '/' +
      hash +
      '.' +
      ext;
    check(part.storageKey === key, 'invalid_storage_key');
    check(
      Number.isSafeInteger(part.sizeBytes) &&
        part.sizeBytes > 0 &&
        part.sizeBytes <= maxMediaBytes(part.mimeType),
      'invalid_size',
    );
    if (files.has(key)) {
      check(files.get(key) === part.sizeBytes, 'conflicting_size');
      return;
    }
    const path = join(root, key);
    check(realpathSync(path) === path, 'linked_object');
    const stat = statSync(path);
    check(stat.isFile() && stat.size === part.sizeBytes, 'size_mismatch');
    check(
      createHash('sha256').update(readFileSync(path)).digest('hex') === hash,
      'hash_mismatch',
    );
    files.set(key, stat.size);
    totals.files++;
    totals.bytes += stat.size;
  }
  function resolve(id) {
    check(assets.has(id), 'missing_registered_asset');
    return assets.get(id);
  }
  function countReferences(value) {
    if (!value || typeof value !== 'object') return 0;
    let count = 0;
    for (const [key, field] of Object.entries(value)) {
      if (field == null) continue;
      if (/(?:^asset|Asset)Ids?$/.test(key)) {
        const ids = key.endsWith('Ids') ? field : [field];
        check(Array.isArray(ids), 'invalid_reference_list');
        for (const id of ids) {
          resolve(id);
          count++;
        }
      } else count += countReferences(field);
    }
    return count;
  }
  try {
    check(
      db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok',
      'database_integrity',
    );
    check(
      !db.prepare('PRAGMA foreign_key_check').get(),
      'foreign_key_violation',
    );
    for (const row of db
      .prepare('SELECT id, asset_json FROM media_uploads')
      .iterate()) {
      if (row.asset_json === null) {
        totals.unfinished++;
        continue;
      }
      const asset = JSON.parse(row.asset_json);
      check(asset.id === row.id, 'asset_id_mismatch');
      verify(asset.original, false);
      const renditions = asset.renditions ?? [];
      check(
        Array.isArray(renditions) && renditions.length <= 1,
        'invalid_renditions',
      );
      for (const part of renditions) {
        check(part.purpose === 'display', 'invalid_purpose');
        verify(part, true);
        totals.renditions++;
      }
      assets.set(row.id, asset);
      totals.confirmed++;
    }
    for (const table of [
      'content_drafts',
      'protected_drafts',
      'publication_revisions',
    ]) {
      let count = 0;
      for (const row of db.prepare('SELECT payload FROM ' + table).iterate()) {
        count += countReferences(JSON.parse(row.payload));
      }
      totals.references[table] = count;
    }
    totals.references.pending = 0;
    for (const row of db
      .prepare(
        "SELECT payload, draft_snapshot FROM publication_operations WHERE state IN ('ready','delivering','unknown')",
      )
      .iterate()) {
      totals.references.pending += countReferences(JSON.parse(row.payload));
      totals.references.pending += countReferences(
        JSON.parse(row.draft_snapshot),
      );
    }
    for (const row of db
      .prepare(
        "SELECT asset_id, sha256 FROM wordpress_media_objects WHERE state='confirmed'",
      )
      .iterate()) {
      check(
        resolve(row.asset_id).original.sha256 === row.sha256,
        'wordpress_hash_mismatch',
      );
      totals.wordpress++;
    }
    for (const row of db
      .prepare(
        'SELECT publication_media_json FROM hosted_staging_jobs WHERE publication_media_json IS NOT NULL',
      )
      .iterate()) {
      const media = JSON.parse(row.publication_media_json);
      check(Array.isArray(media), 'invalid_job_media');
      for (const item of media) {
        const original = resolve(item.id).original;
        check(
          item.sha256 === original.sha256 &&
            item.sizeBytes === original.sizeBytes &&
            item.extension === extensions.get(original.mimeType),
          'job_media_mismatch',
        );
        totals.jobReferences++;
      }
    }
    // A shared storage key cannot authorize a different registration.
    for (const row of db
      .prepare(
        `
      SELECT p.asset_id, p.sha256, p.display_sha256, EXISTS (
        SELECT 1 FROM hosted_staging_jobs j, json_each(j.publication_media_json) item
        WHERE j.operation_id=p.operation_id AND j.attempt=p.attempt
          AND json_extract(item.value,'$.id')=p.asset_id
          AND json_extract(item.value,'$.sha256')=p.sha256
      ) AS authorized FROM publication_media p
    `,
      )
      .iterate()) {
      const asset = resolve(row.asset_id);
      check(asset.original.sha256 === row.sha256, 'grant_hash_mismatch');
      check(row.authorized === 1, 'grant_job_mismatch');
      if (row.display_sha256 !== null) {
        check(
          asset.renditions?.[0]?.sha256 === row.display_sha256,
          'display_grant_mismatch',
        );
        totals.displayGrants++;
      }
      totals.grants++;
    }
    return totals;
  } finally {
    db.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    check(process.argv.length === 4, 'expected_database_and_objects_directory');
    console.log(
      JSON.stringify(auditRestoredMedia(process.argv[2], process.argv[3])),
    );
  } catch (error) {
    // SQLite errors and filesystem paths may contain private data.
    console.error(
      error.code ??
        (/^[a-z_]+$/.test(error.message) ? error.message : 'audit_failed'),
    );
    process.exitCode = 1;
  }
}
