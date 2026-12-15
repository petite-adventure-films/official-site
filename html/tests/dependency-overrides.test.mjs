import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readdirGlob from 'readdir-glob';
import { createRequire } from 'node:module';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

const requireFromPreGyp = createRequire(import.meta.resolve('@mapbox/node-pre-gyp'));
const tar = requireFromPreGyp('tar');

test('node-pre-gyp can create and stream-extract a gzipped binary archive with the patched tar version', { timeout: 5000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'paf-tar-'));
  try {
    await mkdir(join(root, 'package'));
    await mkdir(join(root, 'output'));
    await writeFile(join(root, 'package', 'binary.node'), 'binary fixture');
    const archive = join(root, 'binary.tar.gz');
    await new Promise((resolve, reject) => {
      tar.create({ cwd: root, file: archive, gzip: true, portable: false },
        ['package/binary.node'], (error) => error ? reject(error) : resolve());
    });
    const entries = [];
    await pipeline(createReadStream(archive), tar.extract({
      cwd: join(root, 'output'), strip: 1,
      onentry: (entry) => entries.push(entry.path),
    }));
    assert.equal(await readFile(join(root, 'output', 'binary.node'), 'utf8'), 'binary fixture');
    assert.equal(entries.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('patched minimatch preserves recursive include and ignore for the archive builder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paf-glob-'));
  try {
    await mkdir(join(root, 'nested'));
    await writeFile(join(root, 'keep.txt'), 'a');
    await writeFile(join(root, 'nested', 'keep.txt'), 'b');
    await writeFile(join(root, 'nested', 'skip.txt'), 'c');
    await writeFile(join(root, 'other.json'), '{}');
    const files = await new Promise((resolve, reject) => {
      const paths = [];
      readdirGlob(root, { pattern: '**/*.txt', ignore: '**/skip.txt' })
        .on('match', ({ relative }) => paths.push(relative))
        .on('error', reject)
        .on('end', () => resolve(paths.sort()));
    });
    assert.deepEqual(files, ['keep.txt', 'nested/keep.txt']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
