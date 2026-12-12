import sharp from 'sharp';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDisplay, displayImages } from './display-images.mjs';
import { createHash } from 'node:crypto';

const fixture = (width, height) => sharp({ create: { width, height, channels: 4, background: '#cd568780' } });
test('display WebP respects orientation, alpha, size and animation', async () => {
  const jpg = await fixture(1920, 2560).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const png = await fixture(2560, 1920).png().toBuffer();
  for (const [data, ext] of [[jpg,'jpg'], [png,'png']]) {
    const result = await makeDisplay(data, ext);
    assert(result.length < data.length);
    const meta = await sharp(result).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ['webp',960,720,ext === 'png']);
  }
  for (const width of [959,960]) assert.equal(await makeDisplay(await fixture(width, 100).png().toBuffer(),'png'),null);
  assert.equal(await makeDisplay(Buffer.concat([png.subarray(0,33), Buffer.from('000000086163544c00000000','hex')]),'png'),null);
});
test('checks digest before processing and reuses validated candidates', async () => {
  const bytes = await fixture(1600, 1200).png().toBuffer();
  const hash = b => createHash('sha256').update(b).digest('hex');
  const id = 'asset_'+'a'.repeat(32);
  const asset = { id, sizeBytes: bytes.length, sha256: hash(bytes), extension: 'png' };
  const first = await displayImages([asset], async (_,body) => body ? Response.json({sha256:hash(body)}) : new Response(bytes));
  assert.match(first[id], /^[a-f0-9]{64}$/);
  assert.deepEqual(await displayImages([asset], async () => Response.json({sha256:first[id]})), first);
  await assert.rejects(displayImages([asset], async () => new Response('tampered')), /source_mismatch/);
  assert.deepEqual(await displayImages([asset], async () => new Response(null,{status:204})), {});
});

test('saved WebP generates a smaller display WebP with its own hash', async () => {
  const bytes = await sharp({create: { width: 1920, height: 1080, channels: 3, background: 'green' }}).webp({ quality: 90 }).toBuffer();
  const hash = b => createHash('sha256').update(b).digest('hex');
  const asset = { id: 'asset_'+'e'.repeat(32), sizeBytes: bytes.length, sha256: hash(bytes), extension: 'webp' };
  const result = await displayImages([asset], async (_, body) => {
    if (!body) return new Response(bytes);
    const { width, height, format } = await sharp(body).metadata();
    assert.deepEqual([width,height,format],[960,540,'webp']);
    assert(body.length < bytes.length);
    return Response.json({ sha256: hash(body) });
  });
  assert.match(result[asset.id], /^[a-f0-9]{64}$/);
  assert.notEqual(result[asset.id], asset.sha256);
});
