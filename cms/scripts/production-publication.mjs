import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, readPublicationBase } from './publication-artifacts.mjs';
import { createHash } from 'node:crypto';
import { manifestReleaseHash } from './staging-manifest.mjs';
import { runHostedStagingJob } from './hosted-staging-job.mjs';
import { checkCutover } from '../../scripts/check-cutover.mjs';
import { prepareFailure, stagingDiagnostic } from './staging-diagnostics.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const worker = 'paf-site-production';
const coordinator =
  'https://paf-publication-production.petiteadventurefilms2.workers.dev';
const account = '53b7ac20e59cefa91e5b88831768a248';
const uuid = (v) =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const identity = ({ operationId, attempt, token, hash }) => ({
  operationId,
  attempt,
  token,
  hash,
});
const cleanEnv = () => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  CI: '1',
});

export function gate(e) {
  if (
    e.GITHUB_REPOSITORY !== 'petite-adventure-films/official-site' ||
    e.GITHUB_REF !== 'refs/heads/version-4' ||
    e.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    e.GITHUB_ACTIONS !== 'true' ||
    e.PRODUCTION_PUBLICATION !== 'enabled' ||
    e.WRANGLER_CI_OVERRIDE_NAME ||
    e.PUBLICATION_TARGET !== 'production' ||
    !e.CLOUDFLARE_API_TOKEN ||
    !e.PRODUCTION_BUILD_SECRET ||
    e.PRODUCTION_BUILD_SECRET.length < 32 ||
    !e.PUBLIC_TURNSTILE_SITE_KEY
  )
    throw Error('production_publication_disabled');
}

export function validateClaim(c) {
  const d = c?.manifest?.delivery;
  if (
    !uuid(c?.operationId) ||
    !uuid(c?.token) ||
    !Number.isSafeInteger(c.attempt) ||
    c.attempt < 1 ||
    !/^[a-f0-9]{64}$/.test(c.hash) ||
    d?.hash !== c.hash ||
    d.operationId !== c.operationId ||
    d.attempt !== c.attempt ||
    digest(c.manifest) !== c.candidateHash ||
    !c.manifest.taxonomy ||
    c.manifest.delta ||
    c.manifest.assets?.length !== 0
  )
    throw Error('invalid_publication_input');
}

export async function prepareProduction(c, siteKey) {
  validateClaim(c);
  const base = join(root, '.local/production-bundle');
  await mkdir(base, { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(base, 'job-'));
  try {
    const input = join(tmp, 'input.json');
    await writeFile(input, JSON.stringify(c.manifest), { mode: 0o600 });
    let stdout;
    try {
      ({ stdout } = await exec(
        process.execPath,
        ['cms/scripts/prepare-hosted-release.mjs', input],
        {
          cwd: root,
          env: {
            ...cleanEnv(),
            PUBLICATION_TARGET: 'production-bundle',
            PAF_CANDIDATE_SHA256: c.candidateHash,
            PUBLIC_TURNSTILE_SITE_KEY: siteKey,
          },
          timeout: 900000,
          maxBuffer: 4 * 1024 * 1024,
        },
      ));
    } catch (error) {
      throw prepareFailure(error);
    }
    const { output } = JSON.parse(stdout.trim().split('\n').at(-1));
    const id = output.split('/').at(-2);
    if (!/^[0-9a-f]{64}$/.test(id) || output !== join(base, id, 'site'))
      throw Error('Invalid prepared release');
    const read = async (file) => JSON.parse(await readFile(file, 'utf8'));
    const { releaseId, releaseHash, artifactsHash, workerHash, candidateHash } =
      await read(join(base, id, 'receipt.json'));
    const marker = await read(join(output, '__release.json'));
    const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
    if (
      releaseId !== c.operationId + '-' + c.attempt ||
      releaseHash !== manifestReleaseHash(c.manifest) ||
      marker.candidateHash !== c.candidateHash ||
      candidateHash !== c.candidateHash ||
      hash(artifactsHash + workerHash + releaseId) !== id ||
      hash(await readFile(output + '.worker.mjs')) !== workerHash
    )
      throw Error('Invalid prepared release');
    await readPublicationBase(
      output,
      { releaseId, hash: releaseHash, artifactsHash },
      (await read(output + '.publication.json')).code,
    );
    if (checkCutover(output).errors.length)
      throw Error('Invalid prepared release');
    return { output, releaseId, releaseHash, artifactsHash };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export function siteConfig(output) {
  return {
    name: worker,
    account_id: account,
    compatibility_date: '2026-07-02',
    workers_dev: false,
    preview_urls: false,
    main: output + '.worker.mjs',
    assets: {
      binding: 'ASSETS',
      directory: output,
      run_worker_first: true,
      not_found_handling: '404-page',
    },
    services: [{ binding: 'FORMS', service: 'paf-forms-production' }],
    d1_databases: [
      {
        binding: 'DB',
        database_name: 'paf-cms-production-db',
        database_id: '7049d726-81e1-42f8-8115-b3b7c43fc99f',
      },
    ],
    r2_buckets: [{ binding: 'MEDIA', bucket_name: 'paf-cms-production-media' }],
  };
}

export async function publish(
  e,
  observe,
  fetcher = fetch,
  command = exec,
  prepare = prepareProduction,
) {
  gate(e);
  const call = async (action, data = {}) => {
    const response = await fetcher(coordinator + '/' + action, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: 'Bearer ' + e.PRODUCTION_BUILD_SECRET,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(60000),
    });
    if (
      !response.ok ||
      !response.headers.get('content-type')?.includes('application/json')
    )
      throw Object.assign(Error('Coordinator rejected request'), {
        httpStatus: response.status,
      });
    return response.json();
  };
  let config;
  const wrangler = async (...args) =>
    command(
      join(root, 'cms/node_modules/.bin/wrangler'),
      [...args, '--config', config],
      {
        cwd: root,
        env: {
          ...cleanEnv(),
          CLOUDFLARE_API_TOKEN: e.CLOUDFLARE_API_TOKEN,
          CLOUDFLARE_ACCOUNT_ID: account,
          WRANGLER_SEND_METRICS: 'false',
        },
        timeout: 300000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );
  return runHostedStagingJob({
    observe,
    diagnose: stagingDiagnostic,
    claim: () => call('claim'),
    checkProtection: () => gate(e),
    prepare: async (c) => {
      validateClaim(c);
      const p = await prepare(c, e.PUBLIC_TURNSTILE_SITE_KEY);
      config = join(p.output, '..', 'wrangler.production.json');
      await writeFile(config, JSON.stringify(siteConfig(p.output)), {
        flag: 'wx',
        mode: 0o600,
      });
      return p;
    },
    async upload(p) {
      const { stdout } = await wrangler(
        'versions',
        'upload',
        '--message',
        p.releaseId,
      );
      const versionId = stdout.match(
        /(?:Current )?Version ID:\s+([a-f0-9-]{36})/i,
      )?.[1];
      if (!uuid(versionId)) throw Error('Missing uploaded version');
      return { versionId, releaseId: p.releaseId };
    },
    authorizeActivation: (c, p) =>
      call('activate', {
        ...identity(c),
        versionId: p.versionId,
        releaseHash: p.releaseHash,
      }),
    activate: (p) =>
      wrangler(
        'versions',
        'deploy',
        p.versionId + '@100',
        '--yes',
        '--message',
        p.releaseId,
      ),
    async verify(c, p) {
      const { stdout } = await wrangler('deployments', 'list', '--json');
      const latest = JSON.parse(stdout).sort((a, b) =>
        b.created_on.localeCompare(a.created_on),
      )[0];
      if (
        !uuid(latest?.id) ||
        latest.versions?.length !== 1 ||
        latest.versions[0].version_id !== p.versionId ||
        latest.versions[0].percentage !== 100
      )
        throw Error('Active version mismatch');
      return {
        versionId: p.versionId,
        releaseHash: p.releaseHash,
        artifactsHash: p.artifactsHash,
        deploymentId: latest.id,
      };
    },
    succeed: (c, r) => call('succeed', { ...identity(c), ...r }),
    fail: (c) => call('fail', identity(c)),
  });
}
