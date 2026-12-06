import { wordpressRoutePlan } from './wordpress-route-plan';
// Administrative only. No API route or automatic publication.
import { isDeepStrictEqual } from 'node:util';
import type { Database } from '../repositories/content-drafts';
import {
  digest,
  importWordpressArticles,
  referenceCache,
  validateWordpressRow,
  type Row,
} from './wordpress-import';
const check = (value: unknown, code: string) => {
  if (!value) throw Error(code);
};
type Current = {
  baseline_version: number;
  source_id: number;
  content_id: string;
  row_sha256: string;
  source_row: string;
  source_status: string;
};
type DraftRow = { id: string; version: number; payload: string; type: string };

export async function applyWordpressDelta({
  db,
  bytes,
  expectedHash,
  apply = false,
  limit = 0,
}: {
  db: Database;
  bytes: string;
  expectedHash: string;
  apply?: boolean;
  limit?: number;
}) {
  check(
    /^[a-f0-9]{64}$/.test(expectedHash) && digest(bytes) === expectedHash,
    'input_hash_mismatch',
  );
  const input = JSON.parse(bytes);
  check(
    input.schemaVersion === 'wordpress-delta/v1' &&
      Array.isArray(input.rows) &&
      input.rows.length > 0,
    'invalid_delta',
  );
  check(
    input.capture?.origin === 'https://petiteadventurefilms.com' &&
      ['publish', 'private', 'draft'].every(
        (status) =>
          typeof input.capture[status]?.at === 'string' &&
          Number.isFinite(Date.parse(input.capture[status].at)) &&
          /^[a-f0-9]{64}$/.test(input.capture[status].sha256),
      ) &&
      Array.isArray(input.assets),
    'capture_required',
  );
  check(
    !apply ||
      (Number.isSafeInteger(limit) && limit > 0 && limit <= input.rows.length),
    'explicit_limit_required',
  );
  const refs = await referenceCache(db);
  const current = new Map(
    (
      await db.prepare('SELECT * FROM wordpress_current_imports').all<Current>()
    ).results.map((r) => [r.source_id, r]),
  );
  const drafts = new Map(
    (
      await db
        .prepare('SELECT id,version,type,payload FROM content_drafts')
        .all<DraftRow>()
    ).results.map((r) => [r.id, r]),
  );
  const ids = new Set<number>(),
    slugs = new Set<string>();
  const assets = new Map<string, any>();
  for (const asset of input.assets) {
    check(
      typeof asset.id === 'string' &&
        !assets.has(asset.id) &&
        /^[a-f0-9]{64}$/.test(asset.sha256) &&
        Number.isSafeInteger(asset.sizeBytes) &&
        asset.sizeBytes > 0 &&
        Number.isFinite(Date.parse(asset.verifiedAt)),
      'invalid_asset_evidence',
    );
    const stored = await db
      .prepare(
        'SELECT asset_json FROM media_uploads WHERE id = ? AND asset_json IS NOT NULL',
      )
      .bind(asset.id)
      .first<{ asset_json: string }>();
    check(stored, 'asset_not_confirmed');
    const original = JSON.parse(stored!.asset_json).original;
    check(
      original.sha256 === asset.sha256 &&
        original.sizeBytes === asset.sizeBytes,
      'asset_bytes_changed',
    );
    check(
      Array.isArray(asset.sourceUrls) && asset.sourceUrls.length > 0,
      'asset_source_evidence_missing',
    );
    for (const url of asset.sourceUrls) {
      const binding = await db
        .prepare(
          'SELECT sha256 FROM wordpress_current_media_sources WHERE source_url = ?',
        )
        .bind(url)
        .first<{ sha256: string }>();
      check(
        binding?.sha256 === asset.sha256,
        'media_source_reconciliation_required',
      );
    }
    assets.set(asset.id, asset);
  }
  const checkAssets = (value: any) => {
    if (!value || typeof value !== 'object') return;
    if (typeof value.assetId === 'string')
      check(assets.has(value.assetId), 'asset_evidence_missing');
    if (Array.isArray(value.attachmentAssetIds))
      for (const id of value.attachmentAssetIds)
        check(assets.has(id), 'asset_evidence_missing');
    Object.values(value).forEach(checkAssets);
  };
  const planned: {
    row: Row;
    prior?: Current;
    draft?: DraftRow;
    json: string;
    hash: string;
    operation: string;
    kind: string;
    replay: boolean;
  }[] = [];
  for (const row of input.rows as Row[]) {
    check(
      Number.isSafeInteger(row.legacyId) &&
        row.legacyId > 0 &&
        !ids.has(row.legacyId),
      'invalid_or_duplicate_id',
    );
    ids.add(row.legacyId);
    await validateWordpressRow(refs, row);
    checkAssets(row.candidate);
    if (row.candidate.slug !== undefined) {
      const slug = `${row.type}/${row.candidate.slug}`;
      check(!slugs.has(slug), 'duplicate_slug');
      slugs.add(slug);
    }
    const json = JSON.stringify(row),
      hash = digest(json),
      prior = current.get(row.legacyId);
    const operation = digest(`${expectedHash}:${row.legacyId}`);
    const committed = await db
      .prepare(
        'SELECT next_hash FROM wordpress_article_updates WHERE operation_key = ?',
      )
      .bind(operation)
      .first<{ next_hash: string }>();
    if (committed) {
      check(committed.next_hash === hash, 'operation_reused');
      planned.push({
        row,
        json,
        hash,
        operation,
        kind: 'replay',
        replay: true,
      });
      continue;
    }
    const draft = prior && drafts.get(prior.content_id);
    const kind = !prior
      ? 'added'
      : prior.row_sha256 === hash
        ? 'unchanged'
        : prior.source_status !== row.source.status
          ? 'status_changed'
          : 'updated';
    if (prior && kind !== 'unchanged') {
      const before = JSON.parse(prior.source_row);
      check(
        draft &&
          draft.type === row.type &&
          draft.version === prior.baseline_version &&
          isDeepStrictEqual(JSON.parse(draft.payload), before.candidate),
        'cms_edit_conflict',
      );
      if (
        before.source.status === 'publish' &&
        before.source.path !== (row.source as any).path
      )
        check(
          await db
            .prepare('SELECT 1 FROM wordpress_route_links WHERE source_id=?')
            .bind(row.legacyId)
            .first(),
          'original_route_registration_required',
        );
      const route = wordpressRoutePlan(row);
      if (route?.oldSlug) {
        const owner = await db
          .prepare('SELECT content_id FROM event_url_owners WHERE slug=?')
          .bind(route.oldSlug)
          .first<{ content_id: string | null }>();
        check(
          !owner || owner.content_id === prior.content_id,
          'route_owner_conflict',
        );
      }
      check(
        !(await db
          .prepare(
            "SELECT 1 FROM publication_operations WHERE state IN ('ready','delivering','unknown') OR (state='failed' AND expected_publication_version=COALESCE((SELECT version FROM publication_state WHERE content_id=publication_operations.content_id),0)) LIMIT 1",
          )
          .first()),
        'publication_pending',
      );
      if (before.source.status === 'publish' && row.source.status !== 'publish')
        check(
          await db
            .prepare('SELECT 1 FROM publication_withdrawals WHERE content_id=?')
            .bind(prior.content_id)
            .first(),
          'withdrawal_required',
        );
      check(
        row.source.status === 'publish' ||
          !(await db
            .prepare('SELECT 1 FROM active_publications WHERE content_id = ?')
            .bind(prior.content_id)
            .first()),
        'withdrawal_required',
      );
      check(
        ![...drafts.values()].some(
          (d) =>
            d.id !== prior.content_id &&
            d.type === row.type &&
            row.candidate.slug !== undefined &&
            JSON.parse(d.payload).slug === row.candidate.slug,
        ),
        'slug_conflict',
      );
    }
    planned.push({
      row,
      prior,
      draft,
      json,
      hash,
      operation,
      kind,
      replay: false,
    });
  }
  const additions = planned.filter((p) => p.kind === 'added');
  const additionReport = (rows: Row[]) =>
    JSON.stringify({
      schemaVersion: 'wordpress-combined-preflight/v1',
      summary: { total: rows.length },
      capture: input.capture,
      rows,
    });
  if (additions.length) {
    const b = additionReport(additions.map((p) => p.row));
    await importWordpressArticles({ db, bytes: b, expectedHash: digest(b) });
  }
  const summary = {
    total: planned.length,
    added: 0,
    updated: 0,
    statusChanged: 0,
    unchanged: 0,
    replay: 0,
    missing: [...current.keys()].filter((id) => !ids.has(id)).length,
    applied: 0,
  };
  for (const p of planned) {
    if (p.kind === 'status_changed') summary.statusChanged++;
    else (summary as any)[p.kind]++;
  }
  if (apply)
    for (const p of planned.slice(0, limit)) {
      if (p.replay || p.kind === 'unchanged') continue;
      if (p.kind === 'added') {
        const b = additionReport([p.row]);
        await importWordpressArticles({
          db,
          bytes: b,
          expectedHash: digest(b),
          apply: true,
          limit: 1,
        });
        summary.applied++;
        continue;
      }
      try {
        await db
          .prepare(
            `INSERT INTO wordpress_article_updates
        (operation_key,source_id,content_id,input_hash,capture,previous_hash,next_hash,previous_row,next_row,expected_version,previous_payload,created_at,route_plan)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            p.operation,
            p.row.legacyId,
            p.prior!.content_id,
            expectedHash,
            JSON.stringify(input.capture),
            p.prior!.row_sha256,
            p.hash,
            p.prior!.source_row,
            p.json,
            p.draft!.version,
            p.draft!.payload,
            new Date().toISOString(),
            JSON.stringify(wordpressRoutePlan(p.row)),
          )
          .run();
      } catch (error) {
        const committed = await db
          .prepare(
            'SELECT next_hash FROM wordpress_article_updates WHERE operation_key = ?',
          )
          .bind(p.operation)
          .first<{ next_hash: string }>();
        if (committed?.next_hash !== p.hash)
          throw Error('delta_write_conflict', { cause: error });
      }
      summary.applied++;
    }
  return {
    schemaVersion: 'wordpress-delta-result/v1',
    inputHash: expectedHash,
    summary,
  };
}
