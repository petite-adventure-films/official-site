import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readdirGlob from 'readdir-glob';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const fromPreGyp = createRequire(require.resolve('@mapbox/node-pre-gyp'));
const versioning = require('@mapbox/node-pre-gyp/lib/util/versioning.js');
const packageBinary = require('@mapbox/node-pre-gyp/lib/package.js');
const installPath = require.resolve('@mapbox/node-pre-gyp/lib/install.js');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'paf-tar-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'package');
  const output = join(root, 'output');
  const archive = join(root, 'binary.tar.gz');
  await mkdir(join(source, 'nested'), { recursive: true });
  await mkdir(output);
  await writeFile(join(source, 'binary.node'), 'binary fixture');
  await writeFile(join(source, 'nested', 'data.txt'), 'nested fixture');
  await writeFile(join(source, '.hidden'), 'excluded');
  const options = {
    module_path: source,
    module_name: 'binary',
    staged_tarball: archive,
    hosted_tarball: pathToFileURL(archive).href,
  };
  // Only configuration is stubbed: execute the installed package's real I/O paths.
  t.mock.method(versioning, 'evaluate', () => options);
  const gyp = {
    package_json: { name: 'fixture' },
    opts: { 'update-binary': true },
    todo: [],
  };
  return { root, source, output, archive, options, gyp };
}

async function command(t, fn, gyp) {
  let callback;
  await new Promise((resolve, reject) => {
    callback = t.mock.fn((error) => (error ? reject(error) : resolve()));
    fn(gyp, [], callback);
  });
  assert.equal(callback.mock.callCount(), 1);
}

function loadInstall(t, fetch) {
  // Each load captures the selected transport; extraction remains real.
  if (fetch) {
    fromPreGyp('node-fetch');
    t.mock.method(
      require.cache[fromPreGyp.resolve('node-fetch')],
      'exports',
      fetch,
    );
  }
  delete require.cache[installPath];
  return require(installPath);
}

test(
  'node-pre-gyp packages and installs a local gzip archive with tar 8',
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    await command(t, packageBinary, f.gyp);
    f.options.module_path = f.output;
    await command(t, loadInstall(t), f.gyp);
    assert.equal(
      await readFile(join(f.output, 'binary.node'), 'utf8'),
      'binary fixture',
    );
    assert.equal(
      await readFile(join(f.output, 'nested', 'data.txt'), 'utf8'),
      'nested fixture',
    );
    await assert.rejects(readFile(join(f.output, '.hidden')), {
      code: 'ENOENT',
    });
  },
);

test(
  'node-pre-gyp completes HTTP extraction before reporting success',
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    await command(t, packageBinary, f.gyp);
    const bytes = await readFile(f.archive);
    f.options.module_path = f.output;
    f.options.hosted_tarball = 'https://example.invalid/binary.tar.gz';
    const install = loadInstall(t, async () => ({
      ok: true,
      body: Readable.from(
        (async function* () {
          yield bytes.subarray(0, 10);
          await new Promise((resolve) => setTimeout(resolve, 10));
          yield bytes.subarray(10);
        })(),
      ),
    }));
    await command(t, install, f.gyp);
    assert.equal(
      await readFile(join(f.output, 'nested', 'data.txt'), 'utf8'),
      'nested fixture',
    );
  },
);

test(
  'node-pre-gyp waits for authenticated S3 extraction',
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    await command(t, packageBinary, f.gyp);
    const bytes = await readFile(f.archive);
    const s3 = require('@mapbox/node-pre-gyp/lib/util/s3_setup.js');
    t.mock.method(s3, 'detect', () => ({ bucket: 'fixture', prefix: '' }));
    t.mock.method(s3, 'get_s3', () => ({
      getObject: (_options, cb) => cb(null, { Body: bytes }),
    }));
    // Synthetic credentials only; transport and S3 are stubbed, no external requests.
    const names = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'];
    const saved = names.map((name) => process.env[name]);
    names.forEach((name) => {
      process.env[name] = 'fixture';
    });
    t.after(() =>
      names.forEach((name, i) => {
        if (saved[i] === undefined) delete process.env[name];
        else process.env[name] = saved[i];
      }),
    );
    f.options.module_path = f.output;
    f.options.package_name = 'binary.tar.gz';
    f.options.hosted_tarball = 'https://example.invalid/private.tar.gz';
    const install = loadInstall(t, async () => ({ ok: false, status: 403 }));
    await command(t, install, f.gyp);
    assert.equal(
      await readFile(join(f.output, 'binary.node'), 'utf8'),
      'binary fixture',
    );
  },
);

test(
  'node-pre-gyp testpackage finishes extraction before binary validation',
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    await command(t, packageBinary, f.gyp);
    f.options.module_path = f.output;
    const binaryPath =
      require.resolve('@mapbox/node-pre-gyp/lib/testbinary.js');
    require(binaryPath);
    t.mock.method(
      require.cache[binaryPath],
      'exports',
      (_gyp, _argv, callback) => {
        readFile(join(f.output, 'nested', 'data.txt'), 'utf8').then((data) => {
          assert.equal(data, 'nested fixture');
          callback();
        }, callback);
      },
    );
    const testPath = require.resolve('@mapbox/node-pre-gyp/lib/testpackage.js');
    delete require.cache[testPath];
    await command(t, require(testPath), f.gyp);
  },
);

test(
  'node-pre-gyp reports corrupt archives and empty local archives as errors',
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    f.options.module_path = f.output;
    const install = loadInstall(t);
    await writeFile(f.archive, 'invalid archive');
    await assert.rejects(command(t, install, f.gyp));
    await writeFile(f.archive, gzipSync(Buffer.alloc(1024)));
    await assert.rejects(
      command(t, install, f.gyp),
      /TAR_BAD_ARCHIVE|fatal problem while extracting/,
    );
    assert.deepEqual(f.gyp.todo, []);
  },
);

test(
  'node-pre-gyp propagates download stream failures',
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    f.options.module_path = f.output;
    f.options.hosted_tarball = 'https://example.invalid/broken.tar.gz';
    const install = loadInstall(t, async () => ({
      ok: true,
      body: Readable.from(
        (async function* () {
          throw new Error('fixture download failed');
        })(),
      ),
    }));
    await assert.rejects(command(t, install, f.gyp), /fixture download failed/);
    assert.deepEqual(f.gyp.todo, []);
  },
);

test(
  'node-pre-gyp propagates archive write errors instead of hanging',
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(t);
    f.options.staged_tarball = f.output; // Existing directory cannot be an archive file.
    await assert.rejects(command(t, packageBinary, f.gyp));
  },
);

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
