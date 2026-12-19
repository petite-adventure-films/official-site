export type BackupStatus =
  | { state: 'empty' | 'preparing' | 'failed' | 'expired'; lastCreatedAt: string | null }
  | { state: 'ready'; id: string; dataAt: string; createdAt: string; expiresAt: string; bytes: number };
