export const publicationMediaIndexPath = '/__cms-media/publication.json';
export const publicationMediaVersion = 1;

// Keep the original asset entries readable by earlier Workers.
export function mediaIndex(media: { id: string; sha256: string }[], display: Record<string, string> = {}) {
  const index: Record<string, string> = {};
  for (const asset of media) {
    index[asset.id] = asset.sha256;
    if (display[asset.id]) index[asset.id + '.display'] = display[asset.id];
  }
  return index;
}
