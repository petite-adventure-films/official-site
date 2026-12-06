import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retryingRouteReads } from './retrying-route-reads.mjs';
function fixture(failures, message = 'Network connection lost') {
  let calls = 0;
  const invoke = async () => { calls++; if (calls <= failures) throw Error(message); return 'ok'; };
  const statement = { bind() { return this; }, first: invoke, all: invoke, run: invoke };
  return { db: retryingRouteReads({ prepare: () => statement }, { delay: async () => {} }), calls: () => calls };
}
test('retries transient SELECT failures up to three attempts', async () => {
  const f = fixture(2); assert.equal(await f.db.prepare('SELECT 1').bind(1).first(), 'ok'); assert.equal(f.calls(), 3);
  const exhausted = fixture(3); await assert.rejects(exhausted.db.prepare('SELECT 1').all()); assert.equal(exhausted.calls(), 3);
});
test('does not retry writes or validation/database constraint failures', async () => {
  for (const [sql, method, message] of [['INSERT INTO links VALUES (?)', 'run', 'Network connection lost'], ['INSERT INTO links VALUES (?) RETURNING *', 'first', 'Network connection lost'], ['SELECT 1', 'first', 'wordpress_route_conflict']]) {
    const f = fixture(2, message); await assert.rejects(f.db.prepare(sql)[method]()); assert.equal(f.calls(), 1);
  }
});
