import { publicationCode, maxCodeBytes } from '../../../packages/content-schema/publication-code';
import type { HostedEnvironment } from './hosted-staging';
import { readLimited, sha256 } from './media-files';

// Only expose a generated bundle from the archive belonging to this live claim.
export async function storePublicationCode(request: Request, env: HostedEnvironment, path: string) {
  const code = publicationCode(path);
  if (!code || request.method !== 'PUT' || !request.body) return 404;
  const token = request.headers.get('X-Claim');
  if (!token) return 403;
  const job = await env.DB.prepare("SELECT operation_id, attempt FROM hosted_staging_jobs WHERE state='building' AND claim_token=?")
    .bind(token).first<{ operation_id: string; attempt: number }>();
  if (!job) return 403;
  const release = job.operation_id + '-' + job.attempt;
  const archive = await env.MEDIA.get('publication-artifacts/v1/releases/' + release);
  if (!archive || archive.size > 2 * 1024 * 1024) return 409;
  const record = await new Response(archive.body).json() as { state: { releaseId: string; files: Record<string, string> } };
  const hash = record.state.files[path];
  if (record.state.releaseId !== release || !hash || hash !== request.headers.get('X-Code-SHA256')) return 409;
  const length = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(length) || length < 1 || length > maxCodeBytes) return 413;
  const bytes = await readLimited(request.body, length);
  if (bytes.byteLength !== length || await sha256(bytes) !== hash) return 400;
  const stored = await env.MEDIA.put(code.key, bytes, {
    httpMetadata: { contentType: code.mime }, onlyIf: { etagDoesNotMatch: '*' },
  });
  if (stored) return 201;
  const existing = await env.MEDIA.get(code.key);
  return existing && existing.size === length && await sha256(await readLimited(existing.body, length)) === hash ? 200 : 409;
}
