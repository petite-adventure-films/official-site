// Run only on a stopped, trusted Miniflare fixture under the ignored .local directory.
import { Miniflare } from 'miniflare';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { cp, mkdtemp, realpath, rm, lstat, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { isolatedPublication } from './isolated-publication.mjs';

async function checkTree(dir) {
  if (!(await lstat(dir)).isDirectory()) throw Error('invalid_fixture');
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await checkTree(join(dir, entry.name));
    else if (!entry.isFile()) throw Error('unexpected_file');
  }
}
async function main() {
  const cms = fileURLToPath(new URL('../', import.meta.url));
  const local = await realpath(join(cms, '../.local'));
  const source = await realpath(process.argv[2]);
  if (!source.startsWith(local + sep) || process.argv.length !== 3)
    throw Error('invalid_fixture');
  const temp = await mkdtemp(join(local, 'flow-'));
  let mf;
  try {
    for (const store of ['d1', 'r2']) {
      await checkTree(join(source, store));
      await cp(join(source, store), join(temp, store), { recursive: true });
    }
    const outfile = join(temp, 'services.cjs');
    await build({
      stdin: {
        contents: `
 export * from './worker/repositories/content-drafts';
 export * from './worker/services/publication';
 export * from './worker/services/publication-manifest';
 export * from './src/features/events/draft';`,
        resolveDir: cms,
      },
      bundle: true,
      platform: 'node',
      outfile,
    });
    const {
      ContentDraftRepository,
      PublicationService,
      buildPublicationManifest,
      emptyDraft,
    } = createRequire(import.meta.url)(outfile);
    mf = new Miniflare({
      modules: true,
      compatibilityDate: '2026-07-02',
      script:
        'export default {fetch(){return new Response(null,{status:404})}}',
      host: '127.0.0.1',
      outboundService: () => new Response(null, { status: 403 }),
      d1Databases: { DB: 'isolated510' },
      r2Buckets: { MEDIA: 'isolated510' },
      d1Persist: join(temp, 'd1'),
      r2Persist: join(temp, 'r2'),
    });
    const DB = await mf.getD1Database('DB'),
      MEDIA = await mf.getR2Bucket('MEDIA');
    const drafts = new ContentDraftRepository(DB),
      service = new PublicationService(DB);
    const actor = 'test',
      payload = {
        ...emptyDraft(),
        title: 'rehearsal-' + randomUUID(),
        startDate: '2026/12/30',
        venue: 'test',
      };
    const { id } = await drafts.save({
      actor,
      operationId: randomUUID(),
      payload,
    });
    assert.equal((await drafts.get(id)).payload.title, payload.title);
    const input = (v) => ({
      actor,
      contentId: id,
      operationId: randomUUID(),
      expectedVersion: 1,
      expectedPublicationVersion: v,
    });
    let fail = false,
      route;
    const adapter = isolatedPublication(
      async (d) => {
        // The migration format selects complete CMS content and the R2 reference ledger only.
        const m = await buildPublicationManifest(DB, MEDIA, d, 'migration');
        if (!route) route = d.routes.canonicalPath;
        if (fail) m.delivery = { ...d, attempt: d.attempt + 1 };
        return m;
      },
      { DB, MEDIA },
    );
    const active = async () =>
      !!(await DB.prepare(
        'SELECT 1 FROM active_publications where content_id=?',
      )
        .bind(id)
        .first());
    for (const [v, stop] of [
      [0, false],
      [1, true],
      [1, false],
    ]) {
      const op = stop
        ? await service.prepareWithdrawal(input(v))
        : await service.prepare(input(v), true);
      if (stop) {
        fail = true;
        const before = await (await adapter.fetch('/__release.json')).text();
        assert.equal((await service.deliver(op.id, adapter)).state, 'failed');
        assert(await active());
        assert.equal(
          await (await adapter.fetch('/__release.json')).text(),
          before,
        );
        fail = false;
        await service.retry(op.id);
      }
      const done = await service.deliver(op.id, adapter);
      assert.equal(done.state, 'succeeded');
      assert.equal(await active(), !stop);
      const marker = await (await adapter.fetch('/__release.json')).json();
      assert.equal(marker.releaseId, op.id + (stop ? '-2' : '-1'));
      const response = await adapter.fetch(route);
      assert.equal(response.status, stop ? 404 : 200);
      assert.equal((await response.text()).includes(payload.title), !stop);
      console.log(
        stop
          ? 'withdrawn_after_failed_attempt'
          : v
            ? 'republished'
            : 'published',
      );
    }
  } finally {
    try {
      await mf?.dispose();
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
}
main().catch(() => {
  console.error('isolated_rehearsal_failed');
  process.exitCode = 1;
});
