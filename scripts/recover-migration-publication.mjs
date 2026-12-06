import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { HostedReleaseArtifacts } from '../cms/scripts/hosted-release-artifacts.mjs';
import { publicationTarget } from '../cms/scripts/publication-target.mjs';

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hashPattern = /^[a-f0-9]{64}$/;

export function activeDeployment(deployments) {
  const latest = deployments.toSorted((a, b) => b.created_on.localeCompare(a.created_on))[0];
  const version = latest?.versions?.[0];
  if (!idPattern.test(latest?.id) || latest.versions?.length !== 1 ||
      !idPattern.test(version?.version_id) || version.percentage !== 100)
    throw new Error('active_deployment_not_single_version');
  return { id: latest.id, versionId: version.version_id };
}

export async function recoverMigrationPublication(action, operationId, io) {
  if (!['inspect', 'fail-build', 'confirm-activation'].includes(action) || !idPattern.test(operationId))
    throw new Error('usage: node scripts/recover-migration-publication.mjs <inspect|fail-build|confirm-activation> <operation-id>');
  const job = await io.readJob(operationId);
  if (!job) throw new Error('publication_job_not_found');
  const [deployment, marker] = await Promise.all([io.readDeployment(), io.readMarker()]);
  const evidence = {
    operationId, attempt: job.attempt, operationState: job.operation_state, jobState: job.state,
    candidateVersion: job.version_id, activeVersion: deployment.versionId,
    liveRelease: marker.releaseId, liveHash: marker.hash,
  };
  if (action === 'inspect') return evidence;
  if (!['delivering', 'unknown'].includes(job.operation_state) || !idPattern.test(job.claim_token) ||
      !hashPattern.test(job.content_hash) || !Number.isSafeInteger(job.attempt) || job.attempt < 1)
    throw new Error('publication_job_not_recoverable');
  const identity = { operationId, attempt: job.attempt, token: job.claim_token, hash: job.content_hash };
  if (action === 'fail-build') {
    if (job.state !== 'building' || job.version_id !== null || job.release_hash !== null ||
        marker.releaseId === `${operationId}-${job.attempt}`)
      throw new Error('activation_cannot_be_ruled_out');
    // The coordinator atomically changes building to failed. A delayed runner
    // either wins the activation permit first or is fenced by the failed state.
    await io.report('fail', identity);
  } else {
    if (job.state !== 'activating' || deployment.versionId !== job.version_id ||
        marker.releaseId !== `${operationId}-${job.attempt}` || marker.hash !== job.release_hash ||
        !hashPattern.test(marker.hash) || !hashPattern.test(marker.artifactsHash))
      throw new Error('intended_activation_not_verified');
    const archived = await io.readArchivedRelease(marker.releaseId);
    if (archived?.state?.releaseId !== marker.releaseId || archived.state.releaseHash !== marker.hash ||
        archived.artifactsHash !== marker.artifactsHash)
      throw new Error('intended_artifacts_not_verified');
    await io.report('succeed', {
      ...identity, versionId: deployment.versionId, releaseHash: marker.hash, deploymentId: deployment.id,
    });
  }
  const settled = await io.readJob(operationId);
  if (settled?.attempt !== job.attempt || settled.state !== (action === 'fail-build' ? 'failed' : 'succeeded'))
    throw new Error('publication_job_not_settled');
  return { ...evidence, operationState: settled.operation_state, jobState: settled.state };
}

async function main() {
  const [action, operationId, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error('unexpected_arguments');
  const target = publicationTarget('migration');
  const secret = process.env.STAGING_BUILD_SECRET;
  const access = {
    'CF-Access-Client-Id': process.env.STAGING_SITE_ACCESS_ID,
    'CF-Access-Client-Secret': process.env.STAGING_SITE_ACCESS_SECRET,
  };
  if (!secret || Object.values(access).some(value => !value)) throw new Error('missing_migration_publication_credentials');
  const cwd = fileURLToPath(new URL('../', import.meta.url));
  const exec = promisify(execFile);
  const repository = new HostedReleaseArtifacts((method, key) => fetch(`${target.coordinatorOrigin}/artifacts/${key}`, {
    method, redirect: 'manual', headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15000),
  }));
  async function wranglerJson(args) {
    const { stdout } = await exec('pnpm', ['--dir','cms','exec','wrangler',...args,'--json'], {
      cwd, env: { ...process.env, CI: '1' }, timeout: 60_000, maxBuffer: 1024 * 1024,
    });
    return JSON.parse(stdout);
  }
  const client = {
    async readJob(id) {
      const sql = `SELECT j.attempt,j.state,j.claim_token,j.content_hash,j.version_id,j.release_hash,
        p.state AS operation_state FROM publication_operations p JOIN hosted_staging_jobs j
        ON j.operation_id=p.id AND j.attempt=p.attempt WHERE p.id='${id}'`;
      const response = await wranglerJson(['d1','execute','paf-cms-migration-db','--remote','--config','wrangler.migration.jsonc','--command',sql]);
      return response[0]?.results?.[0];
    },
    async readDeployment() {
      return activeDeployment(await wranglerJson(['deployments','list','--config',target.siteConfig]));
    },
    async readMarker() {
      const response = await fetch(`${target.siteOrigin}/__release.json?recovery=${crypto.randomUUID()}`, {
        headers: access, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000),
      });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        throw new Error('live_release_marker_unavailable');
      const marker = await response.json();
      if (!/^[a-f0-9-]{36}-[1-9][0-9]*$/i.test(marker.releaseId) || !hashPattern.test(marker.hash))
        throw new Error('invalid_live_release_marker');
      return marker;
    },
    async readArchivedRelease(releaseId) {
      return (await repository.get(`releases/${releaseId}`)).json();
    },
    async report(name, input) {
      const response = await fetch(`${target.coordinatorOrigin}/${name}`, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error(`coordinator_http_${response.status}_inspect_before_retry`);
    },
  };
  console.log(JSON.stringify(await recoverMigrationPublication(action, operationId, client)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); }
  catch (error) {
    const message = error.message;
    console.error(/^[a-z0-9_]+$|^usage: node scripts\//.test(message) ? message : 'recovery_check_failed_inspect_before_retry');
    process.exitCode = 1;
  }
}
