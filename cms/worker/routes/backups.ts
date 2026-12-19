import type { BackupStatus } from '../../src/features/backup/status';
import { HttpError } from '../auth';

// The private service owns job deduplication, actor isolation and storage.
export interface BackupService {
  status(actorId: string): Promise<BackupStatus>;
  requestBackup(actorId: string): Promise<BackupStatus>;
  openArchive(actorId: string, id: string): Promise<ReadableStream<Uint8Array> | null>;
}

export async function backups(request: Request, service: BackupService | undefined, actorId: string) {
  if (!service) throw new HttpError(503, 'backup_unavailable');
  const path = new URL(request.url).pathname;
  const download = path.match(/^\/api\/backups\/([a-zA-Z0-9_-]{1,128})\/download$/);
  if (!download && path !== '/api/backups') throw new HttpError(404, 'not_found');
  const create = request.method === 'POST' && !download;
  if (!create && request.method !== 'GET') throw new HttpError(405, 'method_not_allowed');
  const status = await (create ? service.requestBackup(actorId) : service.status(actorId));
  if (status.state !== 'ready' || !(Date.parse(status.expiresAt) > Date.now())) {
    if (download) throw new HttpError(410, 'backup_unavailable');
    return Response.json(
      status.state === 'ready'
        ? { state: 'expired', lastCreatedAt: status.createdAt }
        : {
            state: status.state,
            lastCreatedAt: status.lastCreatedAt,
          },
      { status: status.state === 'preparing' ? 202 : 200 },
    );
  }
  const { id, dataAt, createdAt, expiresAt, bytes } = status;
  if (
    !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    ![dataAt, createdAt].every((value) => Number.isFinite(Date.parse(value)))
  )
    throw new HttpError(503, 'invalid_backup');
  if (!download) return Response.json({ state: 'ready', id, dataAt, createdAt, expiresAt, bytes });
  if (id !== download[1]) throw new HttpError(410, 'backup_unavailable');
  const stream = await service.openArchive(actorId, id);
  if (!stream) throw new HttpError(410, 'backup_unavailable');
  const date = new Date(dataAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-tar',
      'Content-Disposition': `attachment; filename="paf-${date}-${id}.tar"`,
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}
