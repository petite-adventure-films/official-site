import { maxMediaBytes, mediaTypes, type MediaType } from '../../packages/content-schema/media-policy';

export function registeredMigrationMedia(id: string, assetJson: string, sha256: string) {
  const { id: registeredId, original } = JSON.parse(assetJson);
  const mimeType = original?.mimeType as MediaType;
  if (
    !/^asset_[a-f0-9]{32}$/.test(id) || registeredId !== id ||
    !/^[a-f0-9]{64}$/.test(sha256) || original?.sha256 !== sha256 ||
    !Object.hasOwn(mediaTypes, mimeType) ||
    !Number.isSafeInteger(original.sizeBytes) || original.sizeBytes < 1 ||
    original.sizeBytes > maxMediaBytes(mimeType)
  ) throw new Error('invalid_registered_migration_media');
  const extension = mediaTypes[mimeType];
  if (original.storageKey !== `originals/${sha256.slice(0, 2)}/${sha256}.${extension}`)
    throw new Error('invalid_registered_migration_media');
  return { id, extension, sha256, sizeBytes: original.sizeBytes as number, storageKey: original.storageKey as string };
}
