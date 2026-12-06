import type { Database } from '../repositories/content-drafts';
import { ContentDraftRepository } from '../repositories/content-drafts';
import type { MediaBucket } from '../routes/media';
import { buildPublicationManifest } from './publication-manifest';
import { PublicationService, type Delivery } from './publication';
import { PublicationUrls } from './publication-urls';

type MigrationDatabase = Database & { batch(statements: ReturnType<Database['prepare']>[]): Promise<unknown> };
type Imported = { content_id: string; baseline_version: number };
const actor = 'wordpress-migration-batch';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const hash = async (value: string) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))).toString('hex');

function candidateReads(db: Database, id: string): Database {
  // Overlay the frozen, still unpublished rows only for this manifest build.
  const members = `migration_publication_members WHERE operation_id = '${id}'`;
  const batch = `publication_operations WHERE id = '${id}'`;
  const selects = {
    publication_state: `SELECT content_id, 1 AS version, revision_id, content_hash FROM ${members}`,
    active_publications: `SELECT content_id, 1 AS version, revision_id, content_hash FROM ${members}`,
    publication_revisions: `SELECT revision_id AS id, content_id, 1 AS version, payload, content_hash,
      (SELECT created_at FROM ${batch}) AS published_at, '${actor}' AS published_by, NULL AS published_name FROM ${members}`,
    event_canonical_urls: `SELECT content_id, slug FROM ${members}`,
  };
  return {
    prepare: sql => db.prepare(sql.replace(
      /(FROM|JOIN) (publication_state|active_publications|publication_revisions|event_canonical_urls)\b/g,
      (_, clause: string, table: keyof typeof selects) =>
        `${clause} (SELECT * FROM ${table} UNION ALL ${selects[table]})`,
    )),
  };
}

export async function queueMigrationPublication(
  db: MigrationDatabase,
  media: MediaBucket,
  id: string,
  total: number,
  added: number,
) {
  if (!uuid.test(id) || !Number.isSafeInteger(total) || !Number.isSafeInteger(added) ||
      added < 1 || total < added) throw Error('invalid_migration_publication_parameters');
  const baseline = await db.prepare(`SELECT
    (SELECT COUNT(*) FROM wordpress_current_imports WHERE source_status = 'publish') AS total,
    (SELECT COUNT(*) FROM active_publications) AS active`).first<{ total: number; active: number }>();
  if (baseline?.total !== total || baseline.active !== total - added)
    throw Error('unexpected_migration_publication_count');
  const rows = (await db.prepare(`SELECT i.content_id, i.baseline_version FROM wordpress_current_imports i
    WHERE i.source_status = 'publish' AND NOT EXISTS (SELECT 1 FROM publication_state s WHERE s.content_id = i.content_id)
      AND NOT EXISTS (SELECT 1 FROM publication_withdrawals w WHERE w.content_id = i.content_id)
    ORDER BY i.source_id`).all<Imported>()).results;
  if (rows.length !== added) throw Error('unexpected_migration_publication_count');

  const draftRepository = new ContentDraftRepository(db);
  const service = new PublicationService(db);
  async function prepare(row: Imported) {
    const draft = await draftRepository.get(row.content_id);
    if (!draft || draft.version !== row.baseline_version) throw Error('migration_draft_changed');
    const { payload, targetSlug } = await service.prepareCandidate(draft, true);
    const serialized = JSON.stringify(payload);
    return { draft, payload, serialized, targetSlug, contentHash: await hash(serialized) };
  }
  const [first, ...rest] = rows;
  const initial = await prepare(first);
  const routes = await new PublicationUrls(db).plan(first.content_id, initial.targetSlug);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO publication_operations
      (id, actor_id, operation_id, fingerprint, content_id, draft_version, expected_publication_version,
       payload, draft_snapshot, content_hash, state, attempt, created_at, actor_name, target_slug, routes)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'delivering', 1, ?, 'WordPress migration', ?, ?)`)
      .bind(id, actor, id, await hash(JSON.stringify([id, total, added])), first.content_id, initial.draft.version,
        initial.serialized, JSON.stringify(initial.draft.payload), initial.contentHash, now, initial.targetSlug, JSON.stringify(routes)),
    db.prepare('INSERT INTO migration_publication_batches VALUES (?, ?, ?)').bind(id, total, added),
  ]);
  for (let offset = 0; offset < rest.length; offset += 12) {
    const items = await Promise.all(rest.slice(offset, offset + 12).map(prepare));
    await db.batch(items.map(item => db.prepare('INSERT INTO migration_publication_members VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, item.draft.id, item.draft.version, crypto.randomUUID(), item.serialized, item.contentHash, item.targetSlug)));
  }

  const delivery: Delivery = {
    operationId: id, attempt: 1, contentId: first.content_id, hash: initial.contentHash,
    payload: initial.payload, routes,
  };
  const manifest = await buildPublicationManifest(candidateReads(db, id), media, delivery, 'migration');
  const entries = [...manifest.snapshot.events, ...manifest.blogs, ...manifest.articles];
  if (entries.length !== total || new Set(entries.map(entry => entry.imported?.contentId).filter(Boolean)).size !== total)
    throw Error('invalid_migration_publication_manifest_count');
  const serialized = JSON.stringify(manifest);
  const key = `staging-publication/${id}/1/${crypto.randomUUID()}.json`;
  // Upload first. A runner can claim only after the SQL seal succeeds.
  await media.put(key, new TextEncoder().encode(serialized).buffer);
  await db.prepare(`INSERT INTO hosted_staging_jobs (operation_id, attempt, content_hash, manifest_key, state, created_at)
    VALUES (?, 1, ?, ?, 'queued', ?)`).bind(id, initial.contentHash, key, now).run();
  return { operationId: id, total, added, manifestSha256: await hash(serialized) };
}

export async function cancelUnqueuedMigrationPublication(db: Database, id: string) {
  if (!uuid.test(id)) throw Error('invalid_migration_publication_parameters');
  const canceled = await db.prepare(`UPDATE publication_operations SET state = 'failed', receipt = 'abandoned-before-queue', completed_at = ?
    WHERE id = ? AND state IN ('delivering', 'unknown')
      AND EXISTS (SELECT 1 FROM migration_publication_batches b WHERE b.operation_id = publication_operations.id)
      AND NOT EXISTS (SELECT 1 FROM hosted_staging_jobs j WHERE j.operation_id = publication_operations.id)
    RETURNING id`).bind(new Date().toISOString(), id).first();
  return { canceled: Boolean(canceled) };
}
