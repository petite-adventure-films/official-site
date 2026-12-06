import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { registerMediaRoutes } from './register-wordpress-media-routes.mjs';
const prefix =
  'https://www.petiteadventurefilms.com/wp/wp-content/uploads/2020/01/';
function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('PRAGMA foreign_keys=ON');
  for (const file of [
    '0009_media_uploads.sql',
    '0014_wordpress_media_registration.sql',
    '0017_wordpress_media_routes.sql',
  ])
    sql.exec(
      readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'),
    );
  const id = 'asset_' + 'a'.repeat(32),
    sha = 'b'.repeat(64);
  sql
    .prepare('INSERT INTO wordpress_media_objects VALUES(?,?,?,?,?)')
    .run(sha, id, 'confirmed', '{}', '2026-12-06');
  sql
    .prepare(
      'INSERT INTO media_uploads(id,actor,operation_id,request_json,created_at,expires_at,asset_json) VALUES(?,?,?,?,?,0,?)',
    )
    .run(
      id,
      'wordpress-migration-v1',
      'test',
      '{}',
      '2026-12-06',
      JSON.stringify({ id, original: { sha256: sha } }),
    );
  function source(name, hash = sha) {
    sql
      .prepare('INSERT INTO wordpress_media_sources VALUES(?,?,?,?)')
      .run(
        prefix + name,
        hash,
        hash ? 'verified-local' : 'approved-exclusion',
        '{}',
      );
  }
  source('資料.pdf');
  source(encodeURIComponent('資料.pdf'));
  source('missing.png', null);
  const db = {
    prepare(query) {
      const api = (args) => ({
        bind(...bound) {
          return api(bound);
        },
        async all() {
          return { results: sql.prepare(query).all(...args) };
        },
        async run() {
          return sql.prepare(query).run(...args);
        },
      });
      return api([]);
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        for (const s of statements) await s.run();
        sql.exec('COMMIT');
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { sql, db, source, sha };
}
test('all sources preflight, aliases collapse, exclusions stay unmapped; replay adds nothing', async () => {
  const f = fixture();
  try {
    const before = await registerMediaRoutes({ db: f.db });
    assert.equal(before.paths, 1);
    assert.equal(before.excluded, 1);
    assert.equal(before.inserted, 0);
    await assert.rejects(
      registerMediaRoutes({
        db: f.db,
        apply: true,
        expectedHash: 'bad',
        expectedCount: 1,
      }),
      /scope/,
    );
    const a = await registerMediaRoutes({
      db: f.db,
      apply: true,
      expectedHash: before.inputHash,
      expectedCount: 1,
    });
    assert.equal(a.inserted, 1);
    const b = await registerMediaRoutes({
      db: f.db,
      apply: true,
      expectedHash: before.inputHash,
      expectedCount: 1,
    });
    assert.equal(b.inserted, 0);
    assert.throws(
      () => f.sql.exec("UPDATE wordpress_media_routes SET source_url='bad'"),
      /immutable/,
    );
    assert.throws(
      () =>
        f.sql
          .prepare('INSERT INTO wordpress_media_routes VALUES(?,?)')
          .run('/wp/wp-content/uploads/missing.png', prefix + 'missing.png'),
      /unverified/,
    );
  } finally {
    f.sql.close();
  }
});
test('path/exclusion collision, unconfirmed data and unsafe paths stop before any write', async () => {
  for (const change of [
    (f) => f.source('%e8%b3%87%e6%96%99.pdf', null),
    (f) => f.sql.exec("UPDATE wordpress_media_objects SET state='reserved'"),
    (f) => f.source('bad%2fpath.png'),
  ]) {
    const f = fixture();
    try {
      change(f);
      await assert.rejects(registerMediaRoutes({ db: f.db, apply: true }));
      assert.equal(
        f.sql.prepare('SELECT count(*) n FROM wordpress_media_routes').get().n,
        0,
      );
    } finally {
      f.sql.close();
    }
  }
});
test('interrupted registration resumes without altering existing mappings; source drift refuses apply', async () => {
  const f = fixture();
  try {
    for (let i = 0; i < 51; i++) f.source(`extra${i}.pdf`);
    const before = await registerMediaRoutes({ db: f.db });
    const batch = f.db.batch;
    let calls = 0;
    f.db.batch = async (s) => {
      if (++calls === 2) throw Error('interrupted');
      return batch(s);
    };
    await assert.rejects(
      registerMediaRoutes({
        db: f.db,
        apply: true,
        expectedHash: before.inputHash,
        expectedCount: 52,
      }),
      /interrupted/,
    );
    assert.equal(
      f.sql.prepare('SELECT count(*) n FROM wordpress_media_routes').get().n,
      50,
    );
    f.db.batch = batch;
    assert.equal(
      (
        await registerMediaRoutes({
          db: f.db,
          apply: true,
          expectedHash: before.inputHash,
          expectedCount: 52,
        })
      ).inserted,
      2,
    );
    f.source('new.pdf');
    await assert.rejects(
      registerMediaRoutes({
        db: f.db,
        apply: true,
        expectedHash: before.inputHash,
        expectedCount: 52,
      }),
      /scope/,
    );
    assert.equal(
      f.sql.prepare('SELECT count(*) n FROM wordpress_media_routes').get().n,
      52,
    );
  } finally {
    f.sql.close();
  }
});

test('different confirmed assets cannot claim the same normalized path', async () => {
  const f = fixture();
  try {
    const sha = 'c'.repeat(64),
      id = 'asset_' + 'd'.repeat(32);
    f.sql
      .prepare('INSERT INTO wordpress_media_objects VALUES(?,?,?,?,?)')
      .run(sha, id, 'confirmed', '{}', '2026-12-06');
    f.sql
      .prepare(
        'INSERT INTO media_uploads(id,actor,operation_id,request_json,created_at,expires_at,asset_json) VALUES(?,?,?,?,?,0,?)',
      )
      .run(
        id,
        'wordpress-migration-v1',
        'other',
        '{}',
        '2026-12-06',
        JSON.stringify({ id, original: { sha256: sha } }),
      );
    f.source('%e8%b3%87%e6%96%99.pdf', sha);
    await assert.rejects(
      registerMediaRoutes({ db: f.db }),
      /normalized_path_conflict/,
    );
    assert.equal(
      f.sql.prepare('SELECT count(*) n FROM wordpress_media_routes').get().n,
      0,
    );
  } finally {
    f.sql.close();
  }
});
