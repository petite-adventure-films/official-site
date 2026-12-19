import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { publicationTarget } from './publication-target.mjs';

test('targets have separate fixed origins, config and output; staging is backward compatible', () => {
  const staging = publicationTarget(); const migration = publicationTarget('migration');
  assert.deepEqual(staging, publicationTarget('staging'));
  for (const key of Object.keys(staging)) assert.notEqual(staging[key], migration[key]);
  assert.equal(migration.siteWorker, 'paf-site-migration');
  for (const value of ['', 'production', 'https://example.com', '../staging']) assert.throws(() => publicationTarget(value));
});

test('migration build refuses a staging CI target before network or build work', () => {
  assert.throws(() => execFileSync(process.execPath, ['scripts/run-hosted-staging.mjs'], {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', stdio: 'pipe',
    env: { ...process.env, PUBLICATION_TARGET: 'migration', WRANGLER_CI_OVERRIDE_NAME: 'paf-site-staging',
      STAGING_BUILD_SECRET: 'test', STAGING_SITE_ACCESS_ID: 'test', STAGING_SITE_ACCESS_SECRET: 'test', CLOUDFLARE_API_TOKEN: 'test' },
  }), error => error.stderr.includes('Unexpected build target'));
});

test('production rehearsal has no coordinator, deployment target or output override', async () => {
  const { buildTarget } = await import('./publication-target.mjs');
  const target = 'production-rehearsal';
  assert.deepEqual(buildTarget(target), {
    siteOrigin: 'https://www.petiteadventurefilms.com',
    outputDirectory: '../.local/production-rehearsal/site',
  });
  assert.throws(() => publicationTarget(target));
  for (const [settings, error] of [
    [{ PAF_RELEASE_OUTPUT: 'override' }, 'invalid_rehearsal_environment'],
    [{ WRANGLER_CI_OVERRIDE_NAME: 'paf-site-migration' }, 'invalid_rehearsal_environment'],
    [{ PAF_CANDIDATE_SHA256: 'bad' }, 'candidate_digest_mismatch'],
  ]) {
    assert.throws(() => execFileSync(process.execPath, ['scripts/prepare-staging-release.mjs', 'package.json'], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', stdio: 'pipe',
      env: { PUBLICATION_TARGET: target, ...settings },
    }), e => e.stderr.includes(error));
  }
});
