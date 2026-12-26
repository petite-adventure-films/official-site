import { emptyBlogDraft } from '../../src/features/blog/draft';
import type { EnglishRequest, EnglishText } from '../../src/features/english/model';
import { HttpError, type Actor } from '../auth';
import { validateBlogDraft } from '../blog-draft';
import type { Database } from '../repositories/content-drafts';
import { EnglishDrafts } from '../repositories/english-drafts';
import { readJson } from './json';

function validText(value: unknown): value is EnglishText {
  return (
    !!value &&
    typeof value === 'object' &&
    Object.keys(value).every((key) => key === 'title' || key === 'body') &&
    Object.hasOwn(value, 'title') &&
    Object.hasOwn(value, 'body') &&
    validateBlogDraft({ ...emptyBlogDraft(), ...value })
  );
}

function validRequest(value: unknown): value is EnglishRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  const only = (...keys: string[]) =>
    Object.keys(v).every((k) => ['operationId', 'expectedVersion', 'action', ...keys].includes(k));
  if (
    typeof v.operationId !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(v.operationId) ||
    !Number.isSafeInteger(v.expectedVersion) ||
    Number(v.expectedVersion) < 0
  )
    return false;
  switch (v.action) {
    case 'configure':
      return only('enabled') && typeof v.enabled === 'boolean';
    case 'save':
      return (
        only('payload', 'sourceRevision') &&
        validText(v.payload) &&
        (v.sourceRevision === null || typeof v.sourceRevision === 'string')
      );
    case 'restore':
      return only('from') && Number.isSafeInteger(v.from) && Number(v.from) > 0;
    default:
      return false;
  }
}

export async function englishDrafts(request: Request, db: Database, actor: Actor, id: string) {
  const repo = new EnglishDrafts(db, id);
  await repo.requireBlog();
  const version = new URL(request.url).searchParams.get('version');
  if (request.method === 'GET') {
    if (version === null) return Response.json(await repo.read());
    if (!/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(Number(version)))
      throw new HttpError(422, 'invalid_version');
    return Response.json((await repo.revision(Number(version))).payload);
  }
  if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed');
  const input: unknown = await readJson(request);
  if (!validRequest(input)) throw new HttpError(422, 'invalid_english_draft');
  try {return Response.json(await repo.write(actor, input));}
  catch(error){
    if(String(error).includes('english_withdraw_required'))throw new HttpError(409,'english_withdraw_required');
    throw error;
  }
}
