import { expect, test, vi } from 'vitest';
import { handleAuthenticated, secureResponse } from '../app';
import type { BackupService } from './backups';
const origin = 'https://cms.example.test';
const actor = { id: 'alice', email: 'alice@example.test', name: 'Alice' };
const ready = {
  state: 'ready' as const,
  id: 'job1',
  dataAt: '2026-12-12T15:10:00Z',
  createdAt: '2026-12-13T00:15:00Z',
  expiresAt: '2099-01-01T00:00:00Z',
  bytes: 3,
};
function service(): BackupService {
  return {
    status: vi.fn(async () => ({ ...ready, privateKey: 'not-for-ui' })),
    requestBackup: vi.fn(async () => ({ state: 'preparing' as const, lastCreatedAt: null })),
    openArchive: vi.fn(async () => new Response('tar').body),
  };
}
const call = (BACKUPS?: BackupService, path = '/api/backups', init?: RequestInit) =>
  handleAuthenticated(new Request(origin + path, init), { BACKUPS }, actor, origin);
test('backup is unavailable without a service', async () => {
  await expect(call()).rejects.toMatchObject({ status: 503 });
  expect(await (await call(undefined, '/api/session')).json()).not.toHaveProperty('backups');
});
test('creation enforces origin and uses only the authenticated actor', async () => {
  const s = service();
  await expect(call(s, undefined, { method: 'POST' })).rejects.toMatchObject({ status: 403 });
  expect(s.requestBackup).not.toHaveBeenCalled();
  const res = await call(s, undefined, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: '{"actor":"mallory"}',
  });
  expect(res.status).toBe(202);
  expect(s.requestBackup).toHaveBeenCalledWith('alice');
  expect(await (await call(s)).json()).toEqual(ready);
});
test('only the current unexpired file can be streamed', async () => {
  const s = service();
  const path = '/api/backups/job1/download';
  await expect(call(s, '/api/backups/other/download')).rejects.toMatchObject({ status: 410 });
  expect(s.openArchive).not.toHaveBeenCalled();
  const res = secureResponse(await call(s, path));
  expect(s.openArchive).toHaveBeenCalledWith('alice', 'job1');
  expect(res.headers.get('content-disposition')).toContain('paf-2026-12-13-job1.tar');
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await res.text()).toBe('tar');
  s.status = async () => ({ ...ready, expiresAt: '2020-01-01T00:00:00Z' });
  expect(await (await call(s)).json()).toEqual({ state: 'expired', lastCreatedAt: ready.createdAt });
  await expect(call(s, path)).rejects.toMatchObject({ status: 410 });
  expect(s.openArchive).toHaveBeenCalledTimes(1);
});
