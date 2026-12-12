import sharp from 'sharp';
import { createHash } from 'node:crypto';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function animatedPng(bytes) {
  for (let p = 8; p + 12 <= bytes.length; p += 12 + bytes.readUInt32BE(p)) {
    const type = bytes.toString('ascii', p + 4, p + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT') return false;
  }
  throw Error('invalid_png');
}

export async function makeDisplay(bytes, extension) {
  if (extension === 'png' && animatedPng(bytes)) return null;
  const image = sharp(bytes, { limitInputPixels: 2560 ** 2 });
  const info = await image.metadata();
  if (info.format !== (extension === 'jpg' ? 'jpeg' : extension)) throw Error('image_type_mismatch');
  if (info.autoOrient.width <= 960 || info.pages > 1) return null;
  const webp = await image.autoOrient().resize({ width: 960, withoutEnlargement: true })
    .webp(extension === 'png' || info.hasAlpha || (extension === 'webp' && bytes.toString('ascii', 12, 16) === 'VP8L') ? { lossless: true } : { quality: 80 }).toBuffer();
  return webp.length < bytes.length ? webp : null;
}

export async function displayImages(assets, transfer) {
  const result = {};
  for (const asset of assets) {
    const { id, extension, sha256, sizeBytes } = asset;
    if (!['jpg','png','webp'].includes(extension)) continue;
    if (!/^asset_[a-f0-9]{32}$/.test(id)) throw Error('invalid_display_id');
    const response = await transfer(id);
    if (!response.ok) throw Error('display_read_failed');
    if (response.status === 204) continue;
    if (response.headers.get('content-type')?.includes('application/json')) {
      result[id] = (await response.json()).sha256;
      continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== sizeBytes || digest(bytes) !== sha256) throw Error('display_source_mismatch');
    let webp;
    try { webp = await makeDisplay(bytes, extension); }
    catch { console.warn('display_conversion_failed', id); continue; }
    if (!webp) continue;
    const saved = await transfer(id, webp);
    if (!saved.ok || (await saved.json()).sha256 !== digest(webp)) throw Error('display_write_failed');
    result[id] = digest(webp);
  }
  return result;
}
