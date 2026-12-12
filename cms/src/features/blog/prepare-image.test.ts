import { expect, test, vi, afterEach } from 'vitest';
import { fitImage, prepareImage, animatedPng } from './prepare-image';

afterEach(() => vi.unstubAllGlobals());
test('fits the long edge without upscaling or rounding a side to zero', () => {
  expect(fitImage(4032, 3024)).toEqual([2560, 1920]);
  expect(fitImage(3024, 4032)).toEqual([1920, 2560]);
  expect(fitImage(1, 2561)).toEqual([1, 2560]);
  expect(fitImage(2559, 2560)).toEqual([2559, 2560]);
});
test('preserves animations and files that need no conversion', async () => {
  const bytes = new ArrayBuffer(20);
  new DataView(bytes).setUint32(12, 0x6163544c);
  expect(animatedPng(bytes)).toBe(true);
  for (const type of ['image/gif','application/pdf','image/png']) {
    const file = new File([bytes], 'test', { type });
    expect(await prepareImage(file)).toBe(file);
  }
});
test('animated WebP bypasses decoding', async () => {
  const bytes = new Uint8Array(21);
  bytes.set([86,80,56,88], 12);
  bytes[20] = 2;
  const file = new File([bytes], 'moving.webp', { type: 'image/webp' });
  expect(await prepareImage(file)).toBe(file);
});
test('uses the resized WebP, with no JPEG fallback on encoding failure', async () => {
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4032, height: 3024, close }));
  const encode = vi.fn().mockResolvedValueOnce(new Uint8Array([1,2,3])).mockRejectedValueOnce(Error('encode_failed'));
  const drawImage = vi.fn();
  const pixels = { data: new Uint8ClampedArray(4) };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage, getImageData: () => pixels }) }) });
  const image = new File(['original'], 'test.jpg', { type: 'image/jpeg' });
  const result = await prepareImage(image, encode);
  expect(result).toMatchObject({ name: 'test.webp', type: 'image/webp', size: 3 });
  expect(encode).toHaveBeenCalledWith(pixels, false);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2560, 1920);
  await expect(prepareImage(image, encode)).rejects.toThrow('encode_failed');
  expect(close).toHaveBeenCalledTimes(2);
});
test('small PNG is encoded losslessly without enlargement', async () => {
  const bytes = new ArrayBuffer(20);
  new DataView(bytes).setUint32(12, 0x49444154);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 60, height: 40, close() {} }));
  const pixels = { data: new Uint8ClampedArray(4) };
  const drawImage = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage, getImageData: () => pixels }) }) });
  const encode = vi.fn().mockResolvedValue(new Uint8Array([1]));
  await prepareImage(new File([bytes], 'test.png', { type: 'image/png' }), encode);
  expect(encode).toHaveBeenCalledWith(pixels, true);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 60, 40);
});
