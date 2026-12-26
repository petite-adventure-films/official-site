import { activePublicationReads } from '../services/active-publications';
import { currentWordpressReads } from '../services/wordpress-current';
import type { ContentType } from '../../src/features/articles/draft';
export interface Database {
  prepare(sql: string): Statement;
}
interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}
export type Draft = {
  id: string; version: number; type: ContentType; payloadSchemaVersion: string;
  payload: Record<string, unknown>; createdAt: string; updatedAt: string;
  createdBy: string; updatedBy: string;
};
type Row = {
  id: string; version: number; type: ContentType; payload_schema_version: string;
  payload: string; created_at: string; updated_at: string; created_by: string; updated_by: string;
};
export class DraftConflict extends Error {}
export class DraftNotFound extends Error {}

// Canonical JSON makes object-key ordering irrelevant to a request retry.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export async function fingerprint(value: unknown) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(value)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class ContentDraftRepository {
  constructor(private db: Database) {}

  async list(page: number, keyword: string, type: ContentType = 'event') {
    const fields = ['title', 'timeDescription', 'venue', 'address', 'access', 'venueNotes', 'fee', 'organizer', 'notes'];
    const eventWhere = fields.map((field) => `instr(lower(CASE WHEN json_type(payload, '$.${field}') = 'object' THEN COALESCE((SELECT group_concat(value, '') FROM json_tree(content_drafts.payload, '$.${field}.doc') WHERE key = 'text' AND type = 'text'), '') ELSE COALESCE(json_extract(payload, '$.${field}'), '') END), lower(?)) > 0`).join(' OR ');
    const blogWhere = "instr(lower(COALESCE(json_extract(payload, '$.title'), '')), lower(?)) > 0 OR instr(lower(COALESCE((SELECT group_concat(value, '') FROM json_tree(content_drafts.payload, '$.body.doc') WHERE key = 'text' AND type = 'text'), '')), lower(?)) > 0";
    const where = `type = ? AND (${type !== 'event' ? blogWhere : eventWhere})`;
    const params = [type, ...(type !== 'event' ? [keyword, keyword] : fields.map(() => keyword))];
    const count = await this.db.prepare(`SELECT count(*) AS count FROM content_drafts WHERE ${where}`).bind(...params).first<{ count: number }>();
    const total = await this.db.prepare('SELECT count(*) AS count FROM content_drafts WHERE type = ?').bind(type).first<{ count: number }>();
    const db = await currentWordpressReads(await activePublicationReads(this.db));
    const hasImports = await db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wordpress_article_imports'").first();
    // Match importedPublicationDates: WordPress dates have day precision, encoded at midnight UTC.
    const publishedAt = hasImports
      ? `COALESCE(strftime('%Y-%m-%dT00:00:00.000Z', replace(json_extract(i.source_row, '$.source.published'), '/', '-')), r.published_at)`
      : 'r.published_at';
    const rows = await db.prepare(`
      WITH matches AS (SELECT id, created_at FROM content_drafts WHERE ${where})
      SELECT d.id, s.content_id IS NOT NULL AS published
      FROM matches d
      LEFT JOIN publication_state s ON s.content_id = d.id
      LEFT JOIN publication_revisions r ON r.id = s.revision_id
      ${hasImports ? "LEFT JOIN wordpress_article_imports i ON i.content_id = s.content_id AND i.source_status = 'publish'" : ''}
      ORDER BY ${publishedAt} DESC, d.created_at DESC, d.id DESC LIMIT 20 OFFSET ?`)
      .bind(...params, (page - 1) * 20).all<{ id: string; published: number }>();
    const items = await Promise.all(rows.results.map(async row => {
      const draft = await this.get(row.id);
      return draft && { ...draft, published: Boolean(row.published) };
    }));
    return { items, page, pageSize: 20, count: count!.count, total: total!.count };
  }

  async get(id: string): Promise<Draft | null> {
    const row = await this.db.prepare('SELECT * FROM content_drafts WHERE id = ?').bind(id).first<Row>();
    return row ? {
      id: row.id, version: row.version, type: row.type, payloadSchemaVersion: row.payload_schema_version,
      payload: JSON.parse(row.payload), createdAt: row.created_at, updatedAt: row.updated_at,
      createdBy: row.created_by, updatedBy: row.updated_by,
    } : null;
  }

  private async replay(actor: string, operationId: string, hash: string): Promise<Draft | null> {
    const operation = await this.db.prepare('SELECT fingerprint, response FROM draft_operations WHERE actor_id = ? AND operation_id = ?')
      .bind(actor, operationId).first<{ fingerprint: string; response: string }>();
    if (!operation) return null;
    if (operation.fingerprint !== hash) throw new DraftConflict('operation_id_reused');
    return JSON.parse(operation.response);
  }

  async duplicate(input: { actor: string; operationId: string; sourceId: string; expectedVersion: number }): Promise<Draft> {
    const { actor, operationId, sourceId, expectedVersion } = input;
    const hash = await fingerprint({ kind: 'duplicate', sourceId, expectedVersion });
    const prior = await this.replay(actor, operationId, hash);
    if (prior) return prior;
    const source = await this.get(sourceId);
    if (!source) throw new DraftNotFound();
    if (source.version !== expectedVersion) throw new DraftConflict();
    const now = new Date().toISOString();
    const payload = { ...source.payload };
    delete payload.slug; // Copies receive their own initial URL.
    const response: Draft = {
      id: crypto.randomUUID(), version: 1, type: source.type, payloadSchemaVersion: source.payloadSchemaVersion,
      payload, createdAt: now, updatedAt: now, createdBy: actor, updatedBy: actor,
    };
    try {
      await this.db.prepare(`INSERT INTO draft_operations
        (actor_id, operation_id, fingerprint, kind, content_id, expected_version, response, created_at, source_id)
        VALUES (?, ?, ?, 'create', ?, ?, ?, ?, ?)`).bind(
        actor, operationId, hash, response.id, expectedVersion, JSON.stringify(response), now, sourceId,
      ).run();
      return response;
    } catch (error) {
      const replay = await this.replay(actor, operationId, hash);
      if (replay) return replay;
      const latest = await this.get(sourceId);
      if (!latest) throw new DraftNotFound();
      if (latest.version !== expectedVersion) throw new DraftConflict();
      throw error;
    }
  }

  async save(input: {
    actor: string; operationId: string; payload: Record<string, unknown>; type?: ContentType;
    target?: { id: string; expectedVersion: number };
  }): Promise<Draft> {
    const { actor, operationId, payload, target } = input;
    const kind = target ? 'update' : 'create';
    // Keep the original event fingerprint so pre-migration retries remain valid.
    const requestType = target ? (await this.get(target.id))?.type ?? 'event' : input.type ?? 'event';
    const hash = await fingerprint({ kind, payload, target: target ?? null, ...(requestType !== 'event' ? { type: requestType } : {}) });
    const prior = await this.replay(actor, operationId, hash);
    if (prior) return prior;
    const current = target ? await this.get(target.id) : null;
    if (target && !current) throw new DraftNotFound();
    if (target && current!.version !== target.expectedVersion) throw new DraftConflict('draft_version_conflict');
    const now = new Date().toISOString();
    const response: Draft = {
      id: current?.id ?? crypto.randomUUID(), version: (current?.version ?? 0) + 1,
      type: current?.type ?? requestType, payloadSchemaVersion: current?.payloadSchemaVersion ?? `${requestType}-draft/v1`,
      payload, createdAt: current?.createdAt ?? now, updatedAt: now,
      createdBy: current?.createdBy ?? actor, updatedBy: actor,
    };
    try {
      await this.db.prepare(`INSERT INTO draft_operations
        (actor_id, operation_id, fingerprint, kind, content_id, expected_version, response, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(
        actor, operationId, hash, kind, response.id, target?.expectedVersion ?? null, JSON.stringify(response), now,
      ).run();
      return response;
    } catch (error) {
      // A concurrent copy of the same request may have committed first.
      const replay = await this.replay(actor, operationId, hash);
      if (replay) return replay;
      if (target) {
        const latest = await this.get(target.id);
        if (!latest) throw new DraftNotFound();
        if (latest.version !== target.expectedVersion) throw new DraftConflict('draft_version_conflict');
      }
      throw error;
    }
  }
}
