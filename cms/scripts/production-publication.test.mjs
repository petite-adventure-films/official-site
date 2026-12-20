import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest } from './publication-artifacts.mjs';
import {
  gate,
  publish,
  siteConfig,
  validateClaim,
} from './production-publication.mjs';

const env = {
  GITHUB_REPOSITORY: 'petite-adventure-films/official-site',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_ACTIONS: 'true',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  PRODUCTION_PUBLICATION: 'enabled',
  PUBLICATION_TARGET: 'production',
  PUBLIC_TURNSTILE_SITE_KEY: 'fixture',
  CLOUDFLARE_API_TOKEN: 'test-token',
  PRODUCTION_BUILD_SECRET: 'x'.repeat(48),
};
const delivery = {
  operationId: randomUUID(),
  attempt: 1,
  hash: 'f'.repeat(64),
};
const manifest = { delivery, taxonomy: {}, assets: [] };
const claim = {
  ...delivery,
  manifest,
  token: randomUUID(),
  candidateHash: digest(manifest),
};

test('production dispatch requires all gates before acquiring or sending any credentials', async () => {
  gate(env);
  let calls = 0;
  for (const patch of [
    ...Object.keys(env).map((k) => ({ [k]: undefined })),
    { GITHUB_REF: 'refs/heads/version-4' },
    { GITHUB_EVENT_NAME: 'push' },
    { PUBLICATION_TARGET: 'migration' },
    { WRANGLER_CI_OVERRIDE_NAME: 'another' },
    { GITHUB_REPOSITORY: 'example/fork' },
  ]) {
    await assert.rejects(
      publish({ ...env, ...patch }, undefined, () => {
        calls++;
      }),
      /disabled/,
    );
  }
  assert.equal(calls, 0);
});
test('candidate must be complete, unchanged, and match the exact operation', () => {
  validateClaim(claim);
  for (const patch of [
    { hash: 'a'.repeat(64) },
    { token: 'bad' },
    { operationId: randomUUID() },
    { attempt: 2 },
    { candidateHash: 'bad' },
  ])
    assert.throws(() => validateClaim({ ...claim, ...patch }));
  for (const patch of [{ delta: {} }, { assets: [{}] }, { taxonomy: null }]) {
    const changed = { ...manifest, ...patch };
    assert.throws(() =>
      validateClaim({
        ...claim,
        manifest: changed,
        candidateHash: digest(changed),
      }),
    );
  }
});
test('production site has separate name, no routes and the same bindings as the production CMS', async () => {
  const cfg = siteConfig('/tmp/example/site');
  const cms = JSON.parse(
    await readFile(new URL('../wrangler.jsonc', import.meta.url)),
  );
  const coordinator = JSON.parse(
    await readFile(
      new URL('../wrangler.production-builds.jsonc', import.meta.url),
    ),
  );
  assert.equal(cfg.name, 'paf-site-production');
  const forms = JSON.parse(
    await readFile(new URL('../../astro/wrangler.forms.production.jsonc', import.meta.url)),
  );
  assert.equal(forms.name, 'paf-forms-production');
  assert.deepEqual(cfg.services, [{ binding: 'FORMS', service: forms.name }]);
  assert.equal(coordinator.services[0].service, cfg.name);
  assert.equal(coordinator.vars.PRODUCTION_PUBLICATION, 'disabled');
  for (const c of [cfg, coordinator]) {
    assert.equal(c.account_id, cms.account_id);
    assert.equal(
      c.d1_databases[0].database_id,
      cms.d1_databases[0].database_id,
    );
    assert.deepEqual(c.r2_buckets, cms.r2_buckets);
    assert.equal(c.workers_dev, false);
    assert.equal(c.preview_urls, false);
    assert.equal(c.routes, undefined);
  }
});
for (const fault of ['none', 'bad-claim', 'lost-activation', 'denied']) {
  test('one production attempt: ' + fault, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'paf-publication-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const versionId = randomUUID(),
      deploymentId = randomUUID(),
      actions = [],
      commands = [];
    const prepared = {
      releaseId: delivery.operationId + '-1',
      output: join(dir, 'site'),
      releaseHash: 'a'.repeat(64),
      artifactsHash: 'b'.repeat(64),
    };
    const rpc = async (url, init) => {
      const action = new URL(url).pathname.slice(1);
      actions.push(action);
      assert.equal(
        new URL(url).origin,
        'https://paf-publication-production.petiteadventurefilms2.workers.dev',
      );
      assert.equal(init.redirect, 'manual');
      assert.equal(
        init.headers.Authorization,
        'Bearer ' + env.PRODUCTION_BUILD_SECRET,
      );
      if (action === 'claim')
        return Response.json(
          fault === 'bad-claim' ? { ...claim, candidateHash: '' } : claim,
        );
      if (action === 'activate' && fault === 'denied')
        return Response.json({}, { status: 409 });
      if (action === 'succeed')
        assert.deepEqual(JSON.parse(init.body), {
          ...delivery,
          token: claim.token,
          versionId,
          deploymentId,
          releaseHash: prepared.releaseHash,
          artifactsHash: prepared.artifactsHash,
        });
      return Response.json({});
    };
    const command = async (bin, args, opts) => {
      commands.push(args[1]);
      assert.equal(opts.env.PRODUCTION_BUILD_SECRET, undefined);
      assert.equal(opts.env.CLOUDFLARE_API_TOKEN, env.CLOUDFLARE_API_TOKEN);
      assert.equal(
        JSON.parse(await readFile(args.at(-1))).name,
        'paf-site-production',
      );
      if (args[1] === 'upload') return { stdout: 'Version ID: ' + versionId };
      if (args[1] === 'deploy') {
        assert.equal(args[2], versionId + '@100');
        if (fault === 'lost-activation') throw Error('lost');
        return { stdout: '' };
      }
      return {
        stdout: JSON.stringify([
          {
            id: deploymentId,
            versions: [{ version_id: versionId, percentage: 100 }],
          },
        ]),
      };
    };
    const result = await publish(
      env,
      undefined,
      rpc,
      command,
      async () => prepared,
    );
    if (fault === 'bad-claim') {
      assert.equal(result.status, 'failed');
      assert.deepEqual(commands, []);
      assert.deepEqual(actions, ['claim', 'fail']);
    } else if (fault === 'denied') {
      assert.equal(result.status, 'unknown');
      assert.deepEqual(commands, ['upload']);
      assert.deepEqual(actions, ['claim', 'activate']);
    } else {
      assert.equal(result.status, 'succeeded');
      assert.deepEqual(commands, ['upload', 'deploy', 'list']);
      assert.deepEqual(actions, ['claim', 'activate', 'succeed']);
    }
  });
}
