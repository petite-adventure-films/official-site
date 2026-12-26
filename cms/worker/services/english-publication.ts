import type { EnglishReleaseRequest, EnglishReleaseState } from '../../src/features/english/model';
import type { LocalPublicationDelivery } from '../adapters/local-publication';
import { HttpError, type Actor } from '../auth';
import { blogDraftFromPublication, localBlogSlugPrefix } from '../blog-publication';
import type { Database } from '../repositories/content-drafts';
import { EnglishDrafts } from '../repositories/english-drafts';
import { sha256 } from './media-files';
import { PublicationUrls, publicationPath } from './publication-urls';
import type { Delivery, DeliveryResult } from './publication';

export type EnglishDelivery = Pick<LocalPublicationDelivery, 'previewEnglish' | 'deploy' | 'inspectEnglish' | 'localSiteOrigin'>;

type Operation = {
  id: string;
  content_id: string;
  version: number;
  revision: number;
  source_id: string;
  previous_id: string | null;
  hash: string;
  path: string;
  action: 'publish' | 'withdraw';
  state: 'pending' | 'failed' | 'succeeded';
};
const conflict = () => new HttpError(409, 'english_release_conflict');

export class EnglishPublication {
  constructor(
    private db: Database,
    private adapter: EnglishDelivery,
    private id: string,
  ) {}

  private async original() {
    const row = await this.db
      .prepare(
        `SELECT p.revision_id,r.payload,r.published_at,u.slug FROM active_publications p
      JOIN publication_revisions r ON r.id=p.revision_id AND r.content_id=p.content_id
      JOIN event_canonical_urls u ON u.content_id=p.content_id WHERE p.content_id=?`,
      )
      .bind(this.id)
      .first<{ revision_id: string; payload: string; published_at: string; slug: string }>();
    if (!row) throw new HttpError(422, 'japanese_not_published');
    const payload = JSON.parse(row.payload);
    const content = blogDraftFromPublication(payload);
    if (!content || row.slug !== localBlogSlugPrefix + content.slug) throw conflict();
    const routes = await new PublicationUrls(this.db).plan(this.id, row.slug);
    return { row, payload, routes };
  }

  private async settle(op: Operation, result: DeliveryResult) {
    if (result.status === 'unknown') return;
    if (
      result.operationId !== op.id ||
      result.attempt !== 1 ||
      result.hash !== op.hash ||
      !result.receipt
    )
      throw conflict();
    await this.db
      .prepare("UPDATE blog_english_releases SET state=?,receipt=? WHERE id=? AND state='pending'")
      .bind(result.status, result.receipt, op.id)
      .run();
  }

  private async deliver(op: Operation) {
    const { row, payload, routes } = await this.original();
    if (op.source_id !== row.revision_id || routes.canonicalPath !== op.path) throw conflict();
    const text =
      op.action === 'publish'
        ? (await new EnglishDrafts(this.db, this.id).revision(op.revision)).payload
        : null;
    const delivery: Delivery = {
      operationId: op.id,
      attempt: 1,
      contentId: this.id,
      hash: op.hash,
      payload,
      routes,
    };
    await this.settle(
      op,
      await this.adapter.deploy(delivery, { id: this.id, text, publishedAt: row.published_at }),
    );
  }

  private async live() {
    const row = await this.db
      .prepare(
        `SELECT r.id,r.revision,r.source_id AS source,u.slug
     FROM blog_english_live l JOIN blog_english_releases r ON r.id=l.release_id
     JOIN active_publications p ON p.content_id=l.content_id JOIN event_canonical_urls u ON u.content_id=l.content_id
     WHERE l.content_id=?`,
      )
      .bind(this.id)
      .first<{ id: string; revision: number; source: string; slug: string }>();
    if (!row) return null;
    const { slug, ...live } = row;
    return { ...live, url: this.adapter.localSiteOrigin + '/en' + publicationPath(slug) };
  }

  async status(): Promise<EnglishReleaseState> {
    const op = await this.db
      .prepare('SELECT * FROM blog_english_releases WHERE content_id=? ORDER BY rowid DESC LIMIT 1')
      .bind(this.id)
      .first<Operation>();
    if (op?.state === 'pending') {
      const result = await this.adapter.inspectEnglish(op.id, op.hash);
      if (result.status === 'missing') await this.deliver(op);
      else await this.settle(op, result);
    }
    const operation = await this.db
      .prepare(
        'SELECT id,state,action FROM blog_english_releases WHERE content_id=? ORDER BY rowid DESC LIMIT 1',
      )
      .bind(this.id)
      .first<NonNullable<EnglishReleaseState['operation']>>();
    return { operation, live: await this.live() };
  }

  async start(actor: Actor, input: EnglishReleaseRequest) {
    const previous = await this.db
      .prepare('SELECT * FROM blog_english_releases WHERE actor_id=? AND operation_id=?')
      .bind(actor.id, input.operationId)
      .first<Operation>();
    if (previous) {
      if (
        previous.content_id !== this.id ||
        previous.action !== input.action ||
        previous.version !== input.expectedVersion ||
        previous.source_id !== input.sourceRevision ||
        previous.previous_id !== input.previousId
      )
        throw conflict();
      return { id: previous.id };
    }
    const state = await new EnglishDrafts(this.db, this.id).read();
    if (
      !state.enabled ||
      !state.draft ||
      state.version !== input.expectedVersion ||
      state.publishedRevision !== input.sourceRevision
    )
      throw conflict();
    const live = await this.live();
    if ((live?.id ?? null) !== input.previousId || (input.action === 'withdraw' && !live))
      throw conflict();
    if (input.action === 'publish') {
      if (state.sourceRevision !== state.publishedRevision)
        throw new HttpError(422, 'review_source');
      if (!state.draft.title.trim() || !hasContent(state.draft.body.doc))
        throw new HttpError(422, 'english_incomplete');
    }
    const { payload, row, routes } = await this.original();
    if (row.revision_id !== input.sourceRevision) throw conflict();
    const hash = await sha256(new TextEncoder().encode(JSON.stringify(payload)).buffer);
    const id = crypto.randomUUID();
    let op: Operation | null;
    try {
      op = await this.db
        .prepare(
          `INSERT INTO blog_english_releases
       (id,content_id,actor_id,operation_id,action,version,revision,source_id,previous_id,hash,path,created_at,state)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'pending') RETURNING *`,
        )
        .bind(
          id,
          this.id,
          actor.id,
          input.operationId,
          input.action,
          state.version,
          state.history[0].version,
          row.revision_id,
          input.previousId,
          hash,
          routes.canonicalPath,
          new Date().toISOString(),
        )
        .first<Operation>();
    } catch (error) {
      if (/english_release_conflict|UNIQUE constraint failed/.test(String(error))) throw conflict();
      throw error;
    }
    if (!op) throw conflict();
    await this.deliver(op);
    return { id };
  }
}
function hasContent(node: import('../../src/features/blog/draft').BodyNode): boolean {
  return (
    !!node.text?.trim() ||
    ['assetImage', 'inlineAssetImage', 'externalVideo', 'inlineExternalVideo'].includes(
      node.type,
    ) ||
    !!node.content?.some(hasContent)
  );
}

// The editor may have closed the tab before polling finished.
export async function reconcileEnglishPublication(db: Database, adapter: EnglishDelivery) {
  if (!(await db.prepare("SELECT 1 FROM sqlite_master WHERE name='blog_english_releases'").first()))
    return;
  const pending = await db
    .prepare("SELECT content_id FROM blog_english_releases WHERE state='pending' LIMIT 1")
    .first<{ content_id: string }>();
  if (pending) await new EnglishPublication(db, adapter, pending.content_id).status();
}
