import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { emptyBlogDraft } from '../src/features/blog/draft.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, verifyRebuiltAssets, readPublicationBase, writePublicationState } from './publication-artifacts.mjs';

const code = 'a'.repeat(64);
const changed = 'b'.repeat(64);
const options = { allowRebuild: true };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'paf-rebuild-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'site');
  await mkdir(dir);
  await writeFile(join(dir, 'index.html'), 'original');
  const marker = await writePublicationState(dir, { releaseId: 'first', hash: 'c'.repeat(64) }, code, { '/': 'old' });
  return { dir, marker };
}

test('only a verified code change permits a full render, then the next edit is incremental', async t => {
  const { dir, marker } = await fixture(t);
  assert.equal((await readPublicationBase(dir, marker, code, options)).code, code);
  await assert.rejects(readPublicationBase(dir, marker, changed), /incompatible_publication_base/);
  assert.equal((await readPublicationBase(dir, marker, changed, options)).rebuild, true);
  const next = dir + '-next';
  await mkdir(next);
  const activated = await writePublicationState(next, { releaseId: 'next', hash: 'd'.repeat(64) }, changed, { '/': 'new' });
  assert.deepEqual((await readPublicationBase(next, activated, changed, options)).routes, { '/': 'new' });
});

test('changed code never bypasses live marker, state or file checks', async t => {
  const { dir, marker } = await fixture(t);
  for (const key of ['hash', 'releaseId', 'artifactsHash']) {
    await assert.rejects(readPublicationBase(dir, { ...marker, [key]: 'other' }, changed, options), /incompatible_publication_base/);
  }
  await writeFile(join(dir, 'index.html'), 'changed');
  await assert.rejects(readPublicationBase(dir, marker, changed, options), /publication_base_integrity_failed/);
});

test('real migration build replaces obsolete files and resumes incremental rendering', { timeout: 180000 }, async t => {
  const { dir, marker } = await fixture(t);
  const content = { ...emptyBlogDraft(), title: 'Rebuild test', slug: 'test-rebuild' };
  const payload = { type: 'blog', content };
  const path = '/test-rebuild/';
  const manifest = {
    delivery: { operationId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', contentId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      attempt: 1, payload, hash: digest(payload), routes: { canonicalPath: path } },
    snapshot: { schemaVersion: 'cms-events/v1', events: [], filmTags: [], eventTags: [] },
    blogs: [{ path, content, publishedAt: '2016-12-07T00:00:00Z' }], assets: [], articles: [], redirects: [],
  };
  const input = dir + '.json';
  await writeFile(input, JSON.stringify(manifest));
  async function prepare(base, expected, output) {
    const { stdout } = await promisify(execFile)(process.execPath, ['cms/scripts/prepare-staging-release.mjs', input], {
      cwd: new URL('../../', import.meta.url), maxBuffer: 4194304,
      env: { ...process.env, PUBLICATION_TARGET: 'migration', PAF_RELEASE_BASE: base,
        PAF_RELEASE_BASE_MARKER: expected ? JSON.stringify(expected) : '', PAF_VERIFIED_DELTA: '1', PAF_RELEASE_OUTPUT: output },
    });
    return JSON.parse(stdout);
  }
  const seed = await prepare('', '', dir + '-seed');
  await rm(join(seed.output, '__release.json'));
  await writeFile(join(seed.output, 'obsolete.html'), 'old');
  const prior = await writePublicationState(seed.output, { releaseId: marker.releaseId, hash: marker.hash }, code, {});
  const full = await prepare(seed.output, prior, dir + '-full');
  await assert.rejects(readFile(join(full.output, 'obsolete.html')), { code: 'ENOENT' });
  assert.equal(full.rebuilt, true);
  assert.match(await readFile(join(full.output, 'test-rebuild/index.html'), 'utf8'), /Rebuild test/);
  const live = JSON.parse(await readFile(join(full.output, '__release.json'), 'utf8'));
  content.title = 'Updated article';
  manifest.delivery.attempt++;
  manifest.delivery.hash = digest(payload);
  await writeFile(input, JSON.stringify(manifest));
  const next = await prepare(full.output, live, dir + '-next');
  assert.equal(next.rebuilt, false);
  assert.ok(next.rendered.length > 0 && next.rendered.length < full.rendered.length);
  assert.match(await readFile(join(next.output, 'test-rebuild/index.html'), 'utf8'), /Updated article/);
});

test('a full build rejects new, changed and removed static assets', async t => {
  const { dir } = await fixture(t);
  await assert.rejects(verifyRebuiltAssets({ 'old.js': code }, dir), /asset_compatibility/);
  await writeFile(join(dir, 'style.css'), 'changed');
  await assert.rejects(verifyRebuiltAssets({}, dir), /asset_compatibility/);
  await assert.rejects(verifyRebuiltAssets({ 'style.css': code }, dir), /asset_compatibility/);
});

test('keeps old chunks and checks exact new bytes from the live Worker before activation', async t => {
  const { stagePublicationCode } = await import('./publication-code.mjs');
  const { dir } = await fixture(t);
  const output = dir + '-new';
  const old = '_astro/ContactForm.Old12345.js';
  const current = '_astro/ContactForm.New12345.js';
  await mkdir(join(dir, '_astro'));
  await mkdir(join(output, '_astro'), { recursive: true });
  await writeFile(join(dir, old), 'old');
  await writeFile(join(output, current), 'new');
  const { hashPublicationFiles } = await import('./publication-artifacts.mjs');
  const previous = await hashPublicationFiles(dir);
  const additions = await verifyRebuiltAssets(previous, output, dir);
  assert.equal(await readFile(join(output, old), 'utf8'), 'old');
  assert.deepEqual(additions.map(a => a.path), [current]);
  const put = async () => new Response(null, { status: 201 });
  const js = body => new Response(body, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
  for (const response of [new Response(null, { status: 404 }), new Response('new'), js('different')])
    await assert.rejects(stagePublicationCode(output, additions, put, async () => response), /publication_code_probe_failed/);
  await stagePublicationCode(output, additions, put, async () => js('new'));
  await writeFile(join(output, old), 'changed');
  await assert.rejects(verifyRebuiltAssets(previous, output, dir), /asset_compatibility/);
});
