import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { digest as digestState } from './publication-artifacts.mjs';

const sha = /^[a-f0-9]{64}$/;
const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-[1-9][0-9]*$/;
const chunkSize = 2 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

async function parallel(items, work) {
  const queue = items.entries();
  const results = await Promise.allSettled(Array.from({ length: Math.min(items.length, 12) }, async () => {
    for (const [, item] of queue) await work(item);
  }));
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
}

function artifactPath(directory, file) {
  if (typeof file !== 'string' || file.split('/').some(part =>
    !part || part === '.' || part === '..' || /[\\\0]/.test(part))) throw Error('invalid_release_artifact_path');
  return join(directory, file);
}

export class HostedReleaseArtifacts {
  constructor(request) {
    this.request = request;
  }

  async get(key) {
    const response = await this.request('GET', key);
    if (!response.ok || !response.body) throw Error('release_artifact_missing');
    return response;
  }

  async put(key, bytes) {
    const response = await this.request('PUT', key, bytes);
    if (!response.ok) throw Error('release_artifact_store_failed');
  }

  async save(prepared, input, previous) {
    const { output, releaseId, artifactsHash } = prepared;
    if (!id.test(releaseId) || !sha.test(artifactsHash)) throw Error('invalid_archived_release');
    const state = JSON.parse(await readFile(output + '.publication.json', 'utf8'));
    const files = Object.create(null);
    await parallel(Object.entries(state.files), async ([path, hash]) => {
      if (previous?.state.files[path] === hash) {
        files[path] = previous.files[path];
        return;
      }
      const parts = [];
      const actualHash = createHash('sha256');
      for await (const bytes of createReadStream(artifactPath(output, path), { highWaterMark: chunkSize })) {
        actualHash.update(bytes);
        const checksum = digest(bytes);
        await this.put('blobs/' + checksum, bytes);
        parts.push(checksum);
      }
      if (actualHash.digest('hex') !== hash) throw Error('release_artifact_changed_before_store');
      files[path] = parts;
    });
    const manifest = [];
    for await (const bytes of createReadStream(input, { highWaterMark: chunkSize })) {
      const checksum = digest(bytes);
      await this.put('blobs/' + checksum, bytes);
      manifest.push(checksum);
    }
    await this.put('releases/' + releaseId, Buffer.from(JSON.stringify({ state, files, manifest, artifactsHash })));
  }

  async restoreManifest(record) {
    if (!Array.isArray(record.manifest) || !record.manifest.length || !record.manifest.every(part => sha.test(part)))
      throw Error('invalid_archived_publication_input');
    const parts = [];
    for (const part of record.manifest) {
      const bytes = Buffer.from(await (await this.get('blobs/' + part)).arrayBuffer());
      if (digest(bytes) !== part) throw Error('release_artifact_chunk_mismatch');
      parts.push(bytes);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  }

  async restore(expected, directory) {
    if (!id.test(expected.releaseId) || !sha.test(expected.artifactsHash ?? ''))
      throw Error('release_artifact_base_unavailable');
    const response = await this.get('releases/' + expected.releaseId);
    const record = await response.json();
    if (record.artifactsHash !== expected.artifactsHash || record.state?.releaseId !== expected.releaseId ||
      record.state?.releaseHash !== expected.hash || !record.files || !record.state.files ||
      digestState({
        code: record.state.code, routes: record.state.routes,
        files: Object.entries(record.state.files).filter(([path]) => path !== '__release.json'),
      }) !== expected.artifactsHash)
      throw Error('release_artifact_base_mismatch');
    await parallel(Object.entries(record.state.files), async ([path, hash]) => {
      const target = artifactPath(directory, path);
      const parts = Object.hasOwn(record.files, path) ? record.files[path] : null;
      if (!sha.test(hash) || !Array.isArray(parts) || !parts.every(part => sha.test(part)))
        throw Error('invalid_release_artifact_parts');
      await mkdir(dirname(target), { recursive: true });
      const actualHash = createHash('sha256');
      const repository = this;
      async function* contents() {
        for (const part of parts) {
          const bytes = Buffer.from(await (await repository.get('blobs/' + part)).arrayBuffer());
          if (digest(bytes) !== part) throw Error('release_artifact_chunk_mismatch');
          actualHash.update(bytes);
          yield bytes;
        }
      }
      await pipeline(Readable.from(contents()), createWriteStream(target, { flags: 'wx' }));
      if (actualHash.digest('hex') !== hash) throw Error('release_artifact_file_mismatch');
    });
    await writeFile(directory + '.publication.json', JSON.stringify(record.state), { flag: 'wx', mode: 0o600 });
    return record;
  }
}
