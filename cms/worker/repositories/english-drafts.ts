import type {
  EnglishRequest,
  EnglishRevision,
  EnglishState,
  EnglishText,
} from '../../src/features/english/model';
import { validateBlogAssets } from '../blog-draft';
import { HttpError, type Actor } from '../auth';
import { fingerprint, type Database } from './content-drafts';

type RevisionRow = {
  payload: string;
  source_revision: string | null;
  source_snapshot: string | null;
};
const conflict = () => new HttpError(409, 'english_draft_conflict');
const parse = (text: string | null | undefined): EnglishText | null =>
  text ? JSON.parse(text) : null;

export class EnglishDrafts {
  constructor(
    private db: Database,
    private id: string,
  ) {}
  async requireBlog() {
    if (
      !(await this.db
        .prepare("SELECT 1 FROM content_drafts WHERE id=? AND type='blog'")
        .bind(this.id)
        .first())
    )
      throw new HttpError(404, 'blog_not_found');
  }

  private async latest(version: number) {
    return this.db
      .prepare(
        `SELECT payload,source_revision,source_snapshot FROM blog_english_operations
       WHERE content_id=? AND version<=? AND payload IS NOT NULL ORDER BY version DESC LIMIT 1`,
      )
      .bind(this.id, version)
      .first<RevisionRow>();
  }

  async revision(version: number) {
    const row = await this.db
      .prepare(
        `SELECT payload,source_revision,source_snapshot FROM blog_english_operations
      WHERE content_id=? AND version=? AND payload IS NOT NULL`,
      )
      .bind(this.id, version)
      .first<RevisionRow>();
    if (!row) throw new HttpError(404, 'english_revision_not_found');
    return { ...row, payload: JSON.parse(row.payload) as EnglishText };
  }

  // Use the confirmed publication, never an unsaved or more recent Japanese draft.
  private async source() {
    const row = await this.db
      .prepare(
        `SELECT r.id,r.payload FROM active_publications p
      JOIN publication_revisions r ON r.id=p.revision_id AND r.content_id=p.content_id
      WHERE p.content_id=?`,
      )
      .bind(this.id)
      .first<{ id: string; payload: string }>();
    if (!row) return { id: null, text: null };
    const { title, body } = JSON.parse(row.payload).content as EnglishText;
    return { id: row.id, text: { title, body } };
  }

  async read(): Promise<EnglishState> {
    const head = await this.db
      .prepare(
        'SELECT version,enabled FROM blog_english_operations WHERE content_id=? ORDER BY version DESC LIMIT 1',
      )
      .bind(this.id)
      .first<{ version: number; enabled: number }>();
    const version = head?.version ?? 0;
    const [last, source, history] = await Promise.all([
      this.latest(version),
      this.source(),
      this.db
        .prepare(
          `SELECT version,created_at AS createdAt,actor_name AS author,
        json_extract(payload,'$.title') AS title,restored_from AS restoredFrom
        FROM blog_english_operations WHERE content_id=? AND version<=? AND payload IS NOT NULL
        ORDER BY version DESC`,
        )
        .bind(this.id, version)
        .all<EnglishRevision>(),
    ]);
    return {
      version,
      enabled: head?.enabled === 1,
      draft: parse(last?.payload),
      history: history.results,
      sourceRevision: last?.source_revision ?? null,
      source: parse(last?.source_snapshot),
      publishedRevision: source.id,
      publishedSource: source.text,
    };
  }

  async write(actor: Actor, input: EnglishRequest) {
    const hash = await fingerprint({ id: this.id, input });
    const previous = async () => {
      const existing = await this.db
        .prepare(
          'SELECT fingerprint,version FROM blog_english_operations WHERE actor_id=? AND operation_id=?',
        )
        .bind(actor.id, input.operationId)
        .first<{ fingerprint: string; version: number }>();
      if (existing && existing.fingerprint !== hash) throw conflict();
      return existing;
    };
    const prior = await previous();
    if (prior) return { version: prior.version };
    const source = input.action === 'save' ? await this.source() : null;
    if (input.action === 'save' && input.sourceRevision !== source?.id) throw conflict();
    const restored = input.action === 'restore' ? await this.revision(input.from) : null;
    const payload = input.action === 'save' ? input.payload : restored?.payload;
    if (payload) await validateBlogAssets(this.db, payload.body.doc);
    const version = input.expectedVersion + 1;
    // Check the head, setting and source inside the insert so concurrent tabs cannot overwrite a newer edit.
    const row = await this.db
      .prepare(
        `INSERT INTO blog_english_operations
      (content_id,version,actor_id,actor_name,operation_id,fingerprint,created_at,enabled,action,payload,source_revision,source_snapshot,restored_from)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?
      WHERE COALESCE((SELECT MAX(version) FROM blog_english_operations WHERE content_id=?),0)=?
      AND (?='configure' OR (SELECT enabled FROM blog_english_operations WHERE content_id=? AND version=?)=1)
      AND (?!='save' OR (SELECT revision_id FROM active_publications WHERE content_id=?) IS ?)
      ON CONFLICT(actor_id,operation_id) DO NOTHING RETURNING version`,
      )
      .bind(
        this.id,
        version,
        actor.id,
        actor.name,
        input.operationId,
        hash,
        new Date().toISOString(),
        input.action === 'configure' ? Number(input.enabled) : 1,
        input.action,
        payload ? JSON.stringify(payload) : null,
        restored?.source_revision ?? source?.id ?? null,
        restored?.source_snapshot ?? (source?.text ? JSON.stringify(source.text) : null),
        input.action === 'restore' ? input.from : null,
        this.id,
        input.expectedVersion,
        input.action,
        this.id,
        input.expectedVersion,
        input.action,
        this.id,
        source?.id ?? null,
      )
      .first<{ version: number }>();
    if (row) return row;
    const replay = await previous();
    if (!replay) throw conflict();
    return { version: replay.version };
  }
}
