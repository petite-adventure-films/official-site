import type { LocalPublicationDelivery } from '../adapters/local-publication';
import { HttpError, type Actor } from '../auth';
import type { Database } from '../repositories/content-drafts';
import { EnglishDrafts } from '../repositories/english-drafts';
import { EnglishPublication } from '../services/english-publication';
import { readJson } from './json';

export async function englishPublication(
  request: Request,
  db: Database,
  actor: Actor,
  id: string,
  adapter: LocalPublicationDelivery,
  preview: boolean,
) {
  const repo = new EnglishDrafts(db, id);
  await repo.requireBlog();
  const service = new EnglishPublication(db, adapter, id);
  if (!preview && request.method === 'GET') return Response.json(await service.status());
  if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  const input = await readJson(request);
  if (!input || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)
    throw new HttpError(422, 'invalid_version');
  if (preview) {
    const state = await repo.read();
    if (!state.enabled || !state.draft || state.version !== input.expectedVersion)
      throw new HttpError(409, 'english_draft_conflict');
    const original = await db
      .prepare('SELECT published_at FROM publication_revisions WHERE content_id=? AND id=?')
      .bind(id, state.publishedRevision ?? null)
      .first<{ published_at: string }>();
    return Response.json(await adapter.previewEnglish(state.draft, original?.published_at));
  }
  if (
    !['publish', 'withdraw'].includes(input.action) ||
    typeof input.operationId !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(input.operationId) ||
    typeof input.sourceRevision !== 'string' ||
    !(input.previousId === null || typeof input.previousId === 'string') ||
    Object.keys(input).some(
      (k) =>
        !['operationId', 'expectedVersion', 'action', 'sourceRevision', 'previousId'].includes(k),
    )
  )
    throw new HttpError(422, 'invalid_english_release');
  return Response.json(await service.start(actor, input));
}
