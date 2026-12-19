// Node-only adapter for a single offline rehearsal. No network deployment or live credentials.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { digest } from './publication-artifacts.mjs';
import { manifestReleaseHash } from './staging-manifest.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = promisify(execFile);
const origin = 'https://www.petiteadventurefilms.com';

async function render(manifest, bindings) {
  const temp = await mkdtemp(join(root, '.local/isolated-'));
  const candidate = join(temp, 'manifest.json');
  const candidateHash = digest(manifest);
  const options = {
    cwd: root,
    maxBuffer: 4000000,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      PUBLICATION_TARGET: 'production-rehearsal',
      PAF_CANDIDATE_SHA256: candidateHash,
    },
  };
  try {
    await writeFile(candidate, JSON.stringify(manifest), { mode: 0o600 });
    const { stdout } = await run(
      process.execPath,
      ['cms/scripts/prepare-staging-release.mjs', candidate],
      options,
    );
    const { output } = JSON.parse(stdout.trim().split('\n').at(-1));
    const id = output.split('/').at(-2);
    if (
      !/^[a-f0-9]{64}$/.test(id) ||
      output !== join(root, '.local/production-rehearsal', id, 'site')
    )
      throw Error('unexpected_output');
    await run(
      process.execPath,
      ['scripts/verify-production-rehearsal.mjs', id],
      options,
    );
    const receipt = JSON.parse(
      await readFile(join(output, '../receipt.json'), 'utf8'),
    );
    if (
      receipt.candidateHash !== candidateHash ||
      receipt.releaseHash !== manifestReleaseHash(manifest)
    )
      throw Error('unexpected_candidate');
    const worker = (await import(pathToFileURL(output + '.worker.mjs').href))
      .default;
    const state = JSON.parse(
      await readFile(output + '.publication.json', 'utf8'),
    );
    const ASSETS = {
      async fetch(request) {
        let file = new URL(request.url).pathname.slice(1);
        if (!file || file.endsWith('/')) file += 'index.html';
        if (
          !Object.hasOwn(state.files, file) ||
          (file.startsWith('_') && file !== '__release.json')
        )
          return new Response(null, { status: 404 });
        return new Response(await readFile(join(output, file)));
      },
    };
    return {
      receipt,
      fetch: (path) =>
        worker.fetch(new Request(new URL(path, origin)), {
          ...bindings,
          ASSETS,
        }),
    };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export function isolatedPublication(makeManifest, bindings, build = render) {
  let active,
    busy = false;
  const attempts = new Map();
  const result = (d, status, receipt) => ({
    status,
    operationId: d.operationId,
    attempt: d.attempt,
    hash: d.hash,
    receipt,
  });
  const same = (a, b) =>
    a?.operationId === b.operationId &&
    a.attempt === b.attempt &&
    a.hash === b.hash;
  return {
    supportsLocalBlog: true,
    fetch: (path) =>
      active?.site.fetch(path) ??
      Promise.resolve(new Response(null, { status: 503 })),
    async inspect(d) {
      const prior = attempts.get(d.operationId + '-' + d.attempt);
      return same(prior, d) ? prior : { status: 'unknown' };
    },
    async deploy(d) {
      const key = d.operationId + '-' + d.attempt;
      if (attempts.has(key)) {
        const prior = attempts.get(key);
        return same(prior, d) ? prior : { status: 'unknown' };
      }
      if (busy) return { status: 'unknown' };
      busy = true;
      try {
        const manifest = await makeManifest(d);
        if (digest(manifest.delivery) !== digest(d))
          throw Error('wrong_delivery');
        const site = await build(manifest, bindings);
        const marker = await site.fetch('/__release.json');
        if (marker.status !== 200) throw Error('missing_marker');
        const { releaseId, hash, artifactsHash } = await marker.json();
        if (
          releaseId !== d.operationId + '-' + d.attempt ||
          releaseId !== site.receipt.releaseId ||
          hash !== site.receipt.releaseHash ||
          hash !== manifestReleaseHash(manifest) ||
          !artifactsHash ||
          artifactsHash !== site.receipt.artifactsHash
        )
          throw Error('wrong_marker');
        if (
          (await site.fetch('/')).status !== 200 ||
          (await site.fetch('/__cms-media/publication.json')).status !== 404
        )
          throw Error('probe_failed');
        const success = result(d, 'succeeded', 'isolated-' + releaseId);
        attempts.set(key, success);
        active = { site, result: success };
        return success;
      } catch {
        const failure = result(d, 'failed', 'isolated-rejected');
        attempts.set(key, failure);
        return failure;
      } finally {
        busy = false;
      }
    },
  };
}
