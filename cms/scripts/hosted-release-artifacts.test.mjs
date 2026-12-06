import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HostedReleaseArtifacts } from './hosted-release-artifacts.mjs';
import { writePublicationState } from './publication-artifacts.mjs';

test('archives complete releases, reuses unchanged chunks and detects corrupt storage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paf-hosted-release-test-'));
  try {
    const objects = new Map();
    const putKeys = [];
    const repository = new HostedReleaseArtifacts(async (method, key, body) => {
      if (method === 'GET') return objects.has(key) ? new Response(objects.get(key)) : new Response(null, { status: 404 });
      putKeys.push(key);
      if (!objects.has(key)) objects.set(key, body);
      return new Response(null, { status: 201 });
    });
    const input = join(root, 'input.json');
    await writeFile(input, '{"immutable":"input"}');
    const code = 'c'.repeat(64);
    const routes = { '/': 'page' };
    const hash = 'a'.repeat(64);
    const first = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa-1';
    const second = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb-1';
    async function build(releaseId, html) {
      const output = join(root, releaseId);
      await mkdir(output);
      await writeFile(join(output, 'index.html'), html);
      await writeFile(join(output, 'large.bin'), Buffer.alloc(3 * 1024 * 1024, 7));
      await writeFile(join(output, 'empty.txt'), '');
      const marker = await writePublicationState(output, { releaseId, hash }, code, routes);
      return { output, releaseId, marker, artifactsHash: marker.artifactsHash };
    }

    const base = await build(first, 'base');
    await repository.save(base, input);
    const restoredBase = join(root, 'base');
    const baseRecord = await repository.restore(base.marker, restoredBase);
    const largeFileParts = baseRecord.files['large.bin'];
    assert.equal(largeFileParts.length, 2);
    assert.equal((await readFile(join(restoredBase, 'large.bin'))).length, 3 * 1024 * 1024);
    assert.equal(await readFile(join(restoredBase, 'empty.txt'), 'utf8'), '');
    putKeys.length = 0;

    const update = await build(second, 'updated');
    await repository.save(update, input, baseRecord);
    assert.ok(largeFileParts.every(part => !putKeys.includes('blobs/' + part)));
    const restoredUpdate = join(root, 'update');
    await repository.restore(update.marker, restoredUpdate);
    assert.equal(await readFile(join(restoredUpdate, 'index.html'), 'utf8'), 'updated');

    objects.set('blobs/' + largeFileParts[0], Buffer.from('corrupt'));
    await assert.rejects(repository.restore(update.marker, join(root, 'broken')), /release_artifact_chunk_mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
