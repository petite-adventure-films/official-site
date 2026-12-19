import { stagePublicationCode } from './publication-code.mjs';
import { publicationMediaVersion } from '../../packages/content-schema/publication-media.ts';
import { publicationTarget } from './publication-target.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHostedStagingJob } from './hosted-staging-job.mjs';
import { applyPublicationDelta } from './apply-publication-delta.mjs';
import { HostedReleaseArtifacts } from './hosted-release-artifacts.mjs';
import { stagingDiagnostic, prepareFailure, publicationNotice, publicationReporter } from './staging-diagnostics.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const target = publicationTarget(process.env.PUBLICATION_TARGET);
const coordinator = target.coordinatorOrigin;
const site = target.siteOrigin;
const { STAGING_BUILD_SECRET, STAGING_SITE_ACCESS_ID, STAGING_SITE_ACCESS_SECRET, CLOUDFLARE_API_TOKEN } = process.env;
if (!STAGING_BUILD_SECRET || !STAGING_SITE_ACCESS_ID || !STAGING_SITE_ACCESS_SECRET || !CLOUDFLARE_API_TOKEN) throw new Error('Missing hosted staging credentials');
if (process.env.WRANGLER_CI_OVERRIDE_NAME && process.env.WRANGLER_CI_OVERRIDE_NAME !== target.siteWorker) throw new Error('Unexpected build target');
const exec = promisify(execFile);
const access = { 'CF-Access-Client-Id': STAGING_SITE_ACCESS_ID, 'CF-Access-Client-Secret': STAGING_SITE_ACCESS_SECRET };
const buildEnv = { ...process.env };
delete buildEnv.PAF_VERIFIED_DELTA;
delete buildEnv.PAF_INCREMENTAL_VIDEO;
delete buildEnv.PAF_RELEASE_BASE;
delete buildEnv.PAF_RELEASE_BASE_MARKER;
delete buildEnv.PAF_RELEASE_OUTPUT;
for (const key of ['STAGING_BUILD_SECRET','STAGING_SITE_ACCESS_ID','STAGING_SITE_ACCESS_SECRET','CLOUDFLARE_API_TOKEN']) delete buildEnv[key];
const wrangler = (...args) => exec('pnpm', ['--dir','cms','exec','wrangler',...args,'--config',target.siteConfig], {
  cwd: root, env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: '53b7ac20e59cefa91e5b88831768a248', CI: '1' }, timeout: 300_000, maxBuffer: 4 * 1024 * 1024,
});
async function call(action, input = {}) {
  const response = await fetch(`${coordinator}/${action}`, { method: 'POST', redirect: 'manual',
    headers: { Authorization: `Bearer ${STAGING_BUILD_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input), signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw Object.assign(new Error('Coordinator rejected request'), { httpStatus: response.status });
  return response.json();
}
const repository = new HostedReleaseArtifacts((method, key, body) =>
  fetch(`${coordinator}/artifacts/${key}`, {
    method, redirect: 'manual', body, headers: { Authorization: `Bearer ${STAGING_BUILD_SECRET}` },
    signal: AbortSignal.timeout(60_000),
  }));
async function liveMarker() {
  const response = await fetch(`${site}/__release.json?proof=${crypto.randomUUID()}`, {
    redirect: 'manual', cache: 'no-store', headers: access, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw Error('Active release marker unavailable');
  const marker = await response.json();
  if (!marker.releaseId || !/^[a-f0-9]{64}$/.test(marker.hash)) throw Error('Invalid active release marker');
  return marker;
}
const identity = c => ({ operationId: c.operationId, attempt: c.attempt, hash: c.hash, token: c.token });
const uuid = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
let failure;
const reporter = publicationReporter(line => console.log(line), process.env.GITHUB_RUN_ID);
let scratch;
try {
  const result = await runHostedStagingJob({
    observe: reporter.observe,
    diagnose: stagingDiagnostic,
    claim: () => call('claim'),
    async checkProtection() {
      const options = { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15_000) };
      const anonymous = await fetch(site, options);
      const location = anonymous.headers.get('location');
      if (anonymous.status !== 302 || !location || !new URL(location).hostname.endsWith('.cloudflareaccess.com')) throw new Error('Access protection missing');
      if (!(await fetch(site, { ...options, headers: access })).ok) throw new Error('Access authentication failed');
    },
    async prepare(c) {
      scratch = await mkdtemp(join(tmpdir(),'paf-hosted-staging-'));
      const input = join(scratch, 'manifest.json');
      const artifactMode = c.artifactMode ?? 'legacy';
      reporter.mode(artifactMode);
      if (!['legacy', 'seed', 'incremental'].includes(artifactMode) ||
          (artifactMode !== 'legacy' && process.env.PUBLICATION_TARGET !== 'migration'))
        throw Error('Unexpected release artifact mode');
      if (Boolean(c.manifest.delta) !== (artifactMode === 'incremental'))
        throw Error('unexpected_candidate_for_artifact_mode');
      const env = { ...buildEnv };
      let previous;
      let baseMarker;
      if (artifactMode === 'incremental') {
        baseMarker = await liveMarker();
        const directory = join(scratch, 'previous');
        previous = await repository.restore(baseMarker, directory);
        env.PAF_RELEASE_BASE = directory;
        env.PAF_RELEASE_BASE_MARKER = JSON.stringify(baseMarker);
      } else if (c.manifest.publicationMedia?.length) {
        baseMarker = await liveMarker();
        if (baseMarker.publicationMediaVersion !== publicationMediaVersion)
          throw Error('publication_asset_compatibility_required');
      }
      const manifest = c.manifest.delta
        ? applyPublicationDelta(await repository.restoreManifest(previous), c.manifest, baseMarker)
        : c.manifest;
      // applyPublicationDelta has authenticated the previous manifest and merged
      // only the claimed operation. Never fetch live drafts during a full render.
      if (artifactMode === 'incremental') env.PAF_VERIFIED_DELTA = '1';
      // Rollback must already understand the immutable display URL before we emit it.
      if (baseMarker?.displayVersion === 1 && c.manifest.publicationMedia?.length) {
        const { displayImages } = await import('../../astro/scripts/display-images.mjs');
        const generated = await displayImages(c.manifest.publicationMedia, (id, body) =>
          fetch(`${coordinator}/display/${id}`, {
            method: body ? 'PUT' : 'GET', body, redirect: 'manual',
            headers: { Authorization: `Bearer ${STAGING_BUILD_SECRET}`, 'X-Claim': c.token },
            signal: AbortSignal.timeout(60_000),
          }));
        if (Object.keys(generated).length)
          manifest.display = { ...manifest.display, ...generated };
      }
      await writeFile(input, JSON.stringify(manifest), { mode: 0o600 });
      const { stdout } = await exec(process.execPath, ['cms/scripts/prepare-hosted-release.mjs',input], {
        cwd: root, env, timeout: 600_000, maxBuffer: 4 * 1024 * 1024,
      }).catch(error => {
        if (error.stderr?.startsWith('PAF_RENDER_FULL\n')) reporter.mode('full');
        throw prepareFailure(error);
      });
      const prepared = JSON.parse(stdout.trim());
      if (prepared.releaseId !== `${c.operationId}-${c.attempt}` || !/^[a-f0-9]{64}$/.test(prepared.releaseHash)) throw new Error('Invalid prepared release');
      // The coordinator can recover the exact display set from the live marker even after a lost receipt.
      if (manifest.display) await repository.put('blobs/' + prepared.displayHash, Buffer.from(JSON.stringify(manifest.display)));
      if (artifactMode !== 'legacy') await repository.save(prepared, input, previous);
      if (prepared.rebuilt) {
        reporter.mode('full');
        await stagePublicationCode(prepared.output, prepared.codeAssets,
          (path, body, hash) => fetch(coordinator + '/code/' + path, {
            method: 'PUT', redirect: 'manual', body, signal: AbortSignal.timeout(30000),
            headers: { Authorization: 'Bearer ' + STAGING_BUILD_SECRET, 'X-Claim': c.token, 'X-Code-SHA256': hash },
          }),
          path => fetch(new URL('/' + path + '?proof=' + crypto.randomUUID(), site), {
            redirect: 'manual', headers: access, cache: 'no-store', signal: AbortSignal.timeout(15000),
          }));
        console.log(JSON.stringify({ renderMode: 'full', reason: 'publication_code_changed' }));
      }
      console.log(JSON.stringify({ rendered: prepared.rendered.length, removed: prepared.removed.length, artifactMode }));
      return { ...prepared, baseMarker };
    },
    async upload(prepared) {
      const { stdout } = await wrangler('versions','upload','--message',prepared.releaseId);
      const versionId = stdout.match(/(?:Current )?Version ID:\s+([a-f0-9-]{36})/i)?.[1];
      if (!uuid(versionId)) throw new Error('Missing uploaded version');
      return { versionId, releaseId: prepared.releaseId };
    },
    async authorizeActivation(c, p) {
      return call('activate', { ...identity(c), versionId: p.versionId, releaseHash: p.releaseHash,
        ...(p.baseMarker ? { baseMarker: p.baseMarker } : {}) });
    },
    activate: p => wrangler('versions','deploy',`${p.versionId}@100`,'--yes','--message',p.releaseId),
    async verify(c,p) {
      const { stdout } = await wrangler('deployments','list','--json');
      const latest = JSON.parse(stdout).sort((a,b) => b.created_on.localeCompare(a.created_on))[0];
      if (!latest || !uuid(latest.id) || latest.versions?.length !== 1 || latest.versions[0].version_id !== p.versionId || latest.versions[0].percentage !== 100) throw new Error('Active version mismatch');
      const response = await fetch(`${site}/__release.json?attempt=${c.operationId}-${c.attempt}`, {
        redirect: 'manual', cache: 'no-store', headers: access, signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error('Release marker unavailable');
      const marker = await response.json();
      if (marker.releaseId !== p.releaseId || marker.hash !== p.releaseHash || marker.artifactsHash !== p.artifactsHash || marker.displayHash !== p.displayHash) throw new Error('Release marker mismatch');
      return { versionId:p.versionId, releaseHash:p.releaseHash, deploymentId:latest.id };
    },
    succeed: (c,receipt) => call('succeed', { ...identity(c), ...receipt }),
    fail: c => call('fail', identity(c)),
  });
  // No candidate body, credentials or provider error output enters build logs.
  failure = reporter.finish(result.status);
  console.log(`Hosted staging publication: ${result.status}`);
  if (!['succeeded','idle'].includes(result.status)) process.exitCode = 1;
} catch {
  failure = reporter.finish('unknown');
  console.error('Hosted staging publication could not acquire work'); process.exitCode = 1;
} finally { if (scratch) await rm(scratch, { recursive:true, force:true }); }

if (failure && process.env.GITHUB_STEP_SUMMARY) {
  const notice = publicationNotice(failure, process.env.GITHUB_RUN_ID);
  await appendFile(process.env.GITHUB_STEP_SUMMARY, notice + '\n');
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, 'notice<<PAF_END\n' + notice + '\nPAF_END\n');
  }
}
