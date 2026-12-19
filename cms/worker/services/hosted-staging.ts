import { readLimited, sha256 } from './media-files';
import { publicationMediaVersion } from '../../../packages/content-schema/publication-media';
import { publicationTrigger } from './publication-trigger';
import { publicationTarget } from './publication-target';
import type { Database } from '../repositories/content-drafts';
import type { MediaBucket } from '../routes/media';
import { buildPublicationManifest } from './publication-manifest';
import type { Delivery, PublicationDelivery } from './publication';
import { PublicationService } from './publication';
import { CloudflareStagingPublication } from '../adapters/cloudflare-staging-publication';

type Job = { operation_id: string; attempt: number; content_hash: string; manifest_key: string;
  state: string; claim_token: string | null; version_id: string | null; release_hash: string | null; deployment_id: string | null;
  publication_media_json?: string | null };
export type HostedEnvironment = {
  PRODUCTION_PUBLICATION?: string; PRODUCTION_ACTIONS_TOKEN?: string; PRODUCTION_BUILD_SECRET?: string;
  PRODUCTION_SITE?: { fetch(request: Request): Promise<Response> };
  PUBLICATION_TARGET?: string; MIGRATION_ARTIFACT_MODE?: string; DB: Database; MEDIA: MediaBucket; STAGING_BUILD_SECRET?: string;
  STAGING_DEPLOY_HOOK?: string; MIGRATION_ACTIONS_TOKEN?: string; STAGING_SITE_ACCESS_ID?: string; STAGING_SITE_ACCESS_SECRET?: string };
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
export class HostedStaging {
  constructor(private env: HostedEnvironment, private fetcher: typeof fetch = (...args) => fetch(...args)) {
    if (env.PUBLICATION_TARGET !== 'production') publicationTarget(env.PUBLICATION_TARGET);
    else if (env.PRODUCTION_PUBLICATION !== 'enabled') throw Error('production_publication_disabled');
  }

  // Production uses a full snapshot with R2 references. Its own site Worker carries
  // that release's grants. No migration credentials or public HTTP probes are used.
  productionAdapter(): PublicationDelivery {
    if (this.env.PUBLICATION_TARGET !== 'production') throw Error('invalid_publication_target');
    return {
      supportsLocalBlog: true,
      localSiteOrigin: 'https://www.petiteadventurefilms.com',
      deploy: async d => {
        let candidate;
        try {
          candidate = await buildPublicationManifest(this.env.DB, this.env.MEDIA, d, 'migration');
        } catch {
          return { status: 'failed', operationId: d.operationId, attempt: d.attempt, hash: d.hash, receipt: 'snapshot-validation-failed' };
        }
        await this.enqueue(candidate);
        return { status: 'unknown' };
      },
      inspect: async d => {
        const row = await this.job(d.operationId, d.attempt);
        if (!row || row.content_hash !== d.hash || !row.manifest_key.startsWith('production-publication/')) return { status: 'unknown' };
        const identity = { operationId: d.operationId, attempt: d.attempt, hash: d.hash };
        if (row.state === 'failed') return { ...identity, status: 'failed', receipt: 'runner-confirmed-failure' };
        if (row.state !== 'succeeded' || !uuid(row.deployment_id) || !hash(row.release_hash)) return { status: 'unknown' };
        return { ...identity, status: 'succeeded', receipt: row.deployment_id + ':' + row.release_hash };
      },
    };
  }
  private async job(operationId: string, attempt: number) {
    return this.env.DB.prepare('SELECT * FROM hosted_staging_jobs WHERE operation_id = ? AND attempt = ?')
      .bind(operationId, attempt).first<Job>();
  }
  async enqueue(value: { delivery: Delivery; publicationMedia?: readonly unknown[] }): Promise<Response> {
    const d = value.delivery;
    // Only the internal CMS adapter invokes this method; there is no public deploy route.
    const op = await this.env.DB.prepare("SELECT id FROM publication_operations WHERE id = ? AND attempt = ? AND content_hash = ? AND state IN ('delivering','unknown')")
      .bind(d.operationId, d.attempt, d.hash).first();
    if (!op || !['event', 'blog', 'news', 'pressCoverage', 'video'].includes(d.payload.type)) return new Response(null, { status: 409 });
    if (!await this.job(d.operationId, d.attempt)) {
      const bytes = new TextEncoder().encode(JSON.stringify(value)).buffer;
      const key = this.env.PUBLICATION_TARGET === 'production'
        ? `production-publication/${d.operationId}/${d.attempt}/${await sha256(bytes)}.json`
        : `staging-publication/${d.operationId}/${d.attempt}/${crypto.randomUUID()}.json`;
      const inserted = await this.env.DB.prepare(`INSERT OR IGNORE INTO hosted_staging_jobs
        (operation_id, attempt, content_hash, manifest_key, state, created_at) VALUES (?, ?, ?, ?, 'preparing', ?) RETURNING *`)
        .bind(d.operationId, d.attempt, d.hash, key, new Date().toISOString()).first<Job>();
      if (inserted) {
        await this.env.MEDIA.put(key, bytes);
        const media = this.env.PUBLICATION_TARGET === 'migration' && value.publicationMedia?.length
          ? JSON.stringify(value.publicationMedia) : null;
        if (media) {
          await this.env.DB.prepare("UPDATE hosted_staging_jobs SET state = 'queued', publication_media_json = ? WHERE operation_id = ? AND attempt = ? AND state = 'preparing'")
            .bind(media, d.operationId, d.attempt).run();
        } else {
          await this.env.DB.prepare("UPDATE hosted_staging_jobs SET state = 'queued' WHERE operation_id = ? AND attempt = ? AND state = 'preparing'")
            .bind(d.operationId, d.attempt).run();
        }
      }
    }
    await this.trigger();
    return Response.json({ status: 'unknown' });
  }
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === '/deploy')
      return this.enqueue(await request.json() as Parameters<HostedStaging['enqueue']>[0]);
    const value = await request.json() as Record<string, any>;
    const row = await this.job(value.operationId, value.attempt);
    if (!row || row.content_hash !== value.hash) return Response.json({ status: 'unknown' });
    return Response.json({ operationId: row.operation_id, attempt: row.attempt, hash: row.content_hash,
      status: ['succeeded','failed'].includes(row.state) ? row.state : 'unknown',
      releaseHash: row.release_hash, deploymentId: row.deployment_id });
  }
  async trigger() {
    const request = publicationTrigger(this.env);
    if (!request) return;
    const row = await this.env.DB.prepare(`UPDATE hosted_staging_jobs SET hook_requested_at = ? WHERE state = 'queued'
      AND (hook_requested_at IS NULL OR hook_requested_at < ?) RETURNING operation_id`)
      .bind(Date.now(), Date.now() - 60_000).first();
    if (row) {
      const response = await this.fetcher(request);
      if (!response.ok) throw new Error('publication_trigger_rejected');
    }
  }
  async claim() {
    const mode = this.env.PUBLICATION_TARGET === 'migration' ? this.env.MIGRATION_ARTIFACT_MODE : undefined;
    if (mode !== undefined && mode !== 'legacy' && mode !== 'seed' && mode !== 'incremental')
      throw Error('invalid_publication_artifact_mode');
    const production = this.env.PUBLICATION_TARGET === 'production';
    const row = await this.env.DB.prepare(`UPDATE hosted_staging_jobs SET state = 'building', claim_token = ?
      WHERE state = 'queued' AND (manifest_key GLOB 'production-publication/*') = ? AND EXISTS (SELECT 1 FROM publication_operations p WHERE p.id = hosted_staging_jobs.operation_id
        AND p.attempt = hosted_staging_jobs.attempt AND p.state IN ('delivering','unknown')) RETURNING *`)
      .bind(crypto.randomUUID(), production ? 1 : 0).first<Job>();
    if (!row) return null;
    if (production !== row.manifest_key.startsWith('production-publication/')) throw Error('wrong_publication_environment');
    const object = await this.env.MEDIA.get(row.manifest_key);
    if (!object) throw new Error('missing_manifest');
    if (production) {
      const bytes = await new Response(object.body).arrayBuffer();
      const candidateHash = await sha256(bytes);
      if (row.manifest_key !== `production-publication/${row.operation_id}/${row.attempt}/${candidateHash}.json`) throw Error('invalid_candidate');
      return { operationId: row.operation_id, attempt: row.attempt, hash: row.content_hash, token: row.claim_token,
        candidateHash, manifest: JSON.parse(new TextDecoder().decode(bytes)) };
    }
    return { operationId: row.operation_id, attempt: row.attempt, hash: row.content_hash, token: row.claim_token,
      manifest: await new Response(object.body).json(), ...(mode ? { artifactMode: mode } : {}) };
  }
  async report(action: string, input: Record<string, any>) {
    if (!uuid(input.operationId) || !uuid(input.token) || !Number.isSafeInteger(input.attempt) || !hash(input.hash)) return false;
    const row = await this.job(input.operationId, input.attempt);
    if (!row || row.claim_token !== input.token || row.content_hash !== input.hash) return false;
    const production = this.env.PUBLICATION_TARGET === 'production';
    if (production && (!row.manifest_key.startsWith('production-publication/') || input.baseMarker !== undefined)) return false;
    if (action === 'activate') {
      if (!uuid(input.versionId) || !hash(input.releaseHash)) return false;
      if (input.baseMarker !== undefined) {
        const base = input.baseMarker;
        if (!base || typeof base.releaseId !== 'string' || !hash(base.hash) || !hash(base.artifactsHash)) return false;
        const url = new URL('/__release.json', publicationTarget(this.env.PUBLICATION_TARGET).siteOrigin);
        url.searchParams.set('base', input.token);
        const current = await this.fetcher(url, {
          redirect: 'manual', cache: 'no-store',
          headers: { 'CF-Access-Client-Id': this.env.STAGING_SITE_ACCESS_ID!, 'CF-Access-Client-Secret': this.env.STAGING_SITE_ACCESS_SECRET! },
        });
        if (!current.ok || !current.headers.get('Content-Type')?.includes('application/json')) return false;
        const marker = await current.json() as {
          releaseId: string; hash: string; artifactsHash?: string; publicationMediaVersion?: number;
        };
        if (marker.releaseId !== base.releaseId || marker.hash !== base.hash ||
            marker.artifactsHash !== base.artifactsHash || marker.publicationMediaVersion !== base.publicationMediaVersion) return false;
      }
      // Exactly one permit. A repeated request cannot activate an old build again.
      return Boolean(await this.env.DB.prepare(`UPDATE hosted_staging_jobs SET state = 'activating', version_id = ?, release_hash = ?
        WHERE operation_id = ? AND attempt = ? AND claim_token = ? AND state = 'building' RETURNING operation_id`)
        .bind(input.versionId, input.releaseHash, input.operationId, input.attempt, input.token).first());
    }
    if (action === 'fail') {
      if (row.state === 'failed') return true;
      return Boolean(await this.env.DB.prepare(`UPDATE hosted_staging_jobs SET state = 'failed'
        WHERE operation_id = ? AND attempt = ? AND claim_token = ? AND state = 'building' RETURNING operation_id`)
        .bind(input.operationId, input.attempt, input.token).first());
    }
    if (action !== 'succeed' || !uuid(input.deploymentId) || input.versionId !== row.version_id || input.releaseHash !== row.release_hash) return false;
    if (row.state === 'succeeded') return row.deployment_id === input.deploymentId;
    if (row.state !== 'activating') return false;
    const live = production ? await this.env.PRODUCTION_SITE?.fetch(
      new Request('https://www.petiteadventurefilms.com/__release.json', { redirect: 'manual', cache: 'no-store' })
    ) : await this.fetcher(`${publicationTarget(this.env.PUBLICATION_TARGET).siteOrigin}/__release.json?attempt=${row.operation_id}-${row.attempt}`, {
      redirect: 'manual', cache: 'no-store', headers: { 'CF-Access-Client-Id': this.env.STAGING_SITE_ACCESS_ID!, 'CF-Access-Client-Secret': this.env.STAGING_SITE_ACCESS_SECRET! },
    });
    if (!live?.ok || !live.headers.get('Content-Type')?.includes('application/json')) return false;
    const marker = await live.json() as { releaseId: string; hash: string; candidateHash?: string; artifactsHash?: string; publicationMediaVersion?: number; displayHash?: string };
    if (marker.releaseId !== `${row.operation_id}-${row.attempt}` || marker.hash !== row.release_hash) return false;
    if (production && (!hash(marker.artifactsHash) || marker.artifactsHash !== input.artifactsHash ||
        !hash(marker.candidateHash) || row.manifest_key !== `production-publication/${row.operation_id}/${row.attempt}/${marker.candidateHash}.json`)) return false;
    if (row.publication_media_json) {
      if (this.env.PUBLICATION_TARGET !== 'migration' || marker.publicationMediaVersion !== publicationMediaVersion) return false;
      let display: Record<string, string> = {};
      if (marker.displayHash !== undefined) {
        if (!hash(marker.displayHash)) return false;
        const object = await this.env.MEDIA.get('publication-artifacts/v1/blobs/' + marker.displayHash);
        if (!object || object.size > 2 * 1024 * 1024) return false;
        const bytes = await readLimited(object.body, object.size);
        if (await sha256(bytes) !== marker.displayHash) return false;
        display = JSON.parse(new TextDecoder().decode(bytes));
        if (!display || typeof display !== 'object' || Array.isArray(display) ||
            Object.entries(display).some(([id, digest]) => !/^asset_[a-f0-9]{32}$/.test(id) || !hash(digest))) return false;
      }
      const refs = JSON.parse(row.publication_media_json) as { id: string; sha256: string }[];
      const grants = refs.map(({ id, sha256 }) => ({ id, sha256, display: display[id] }));
      const encodedGrants = JSON.stringify(grants);
      if (grants.some(grant => grant.display)) {
        const mismatch = await this.env.DB.prepare(`SELECT 1 FROM json_each(?) AS refs
          LEFT JOIN media_uploads u ON u.id = refs.value ->> '$.id'
          WHERE refs.value ->> '$.display' IS NOT NULL AND
            (json_extract(u.asset_json, '$.original.sha256') IS NOT (refs.value ->> '$.sha256')
             OR json_extract(u.asset_json, '$.renditions[0].sha256') IS NOT (refs.value ->> '$.display'))
          LIMIT 1`).bind(encodedGrants).first();
        if (mismatch) return false;
      }
      // A verified deployment can only grant the identities from its frozen candidate.
      await this.env.DB.prepare(`INSERT INTO publication_media (asset_id, sha256, display_sha256, operation_id, attempt)
        SELECT refs.value ->> '$.id', refs.value ->> '$.sha256', refs.value ->> '$.display', j.operation_id, j.attempt
        FROM json_each(?) AS refs CROSS JOIN hosted_staging_jobs j
        WHERE j.operation_id = ? AND j.attempt = ? AND j.state = 'activating'
        ON CONFLICT(asset_id) DO NOTHING`)
        .bind(encodedGrants, row.operation_id, row.attempt).run();
    }
    await this.env.DB.prepare(`UPDATE hosted_staging_jobs SET state = 'succeeded', deployment_id = ?
      WHERE operation_id = ? AND attempt = ? AND state = 'activating'`).bind(input.deploymentId, row.operation_id, row.attempt).run();
    return true;
  }
  async reconcile() {
    await this.trigger();
    const rows = await this.env.DB.prepare(`SELECT p.id FROM publication_operations p JOIN hosted_staging_jobs j
      ON j.operation_id = p.id AND j.attempt = p.attempt WHERE p.state IN ('delivering','unknown') AND j.state IN ('succeeded','failed')`).all<{id: string}>();
    const adapter = this.env.PUBLICATION_TARGET === 'production' ? this.productionAdapter() : new CloudflareStagingPublication(this.env.DB, this.env.MEDIA, this, {
      id: this.env.STAGING_SITE_ACCESS_ID!, secret: this.env.STAGING_SITE_ACCESS_SECRET!,
    }, this.fetcher, this.env.PUBLICATION_TARGET);
    for (const row of rows.results) await new PublicationService(this.env.DB).reconcile(row.id, adapter);
  }
}
