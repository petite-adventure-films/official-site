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
  for (const type of ['image/gif','image/webp','application/pdf','image/png']) {
    const file = new File([bytes], 'test', { type });
    expect(await prepareImage(file)).toBe(file);
  }
});
test('uploads only the resized JPEG; does not silently upload on encoding failure', async () => {
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4032, height: 3024, close }));
  const encode = vi.fn().mockImplementationOnce(cb => cb(new Blob(['small'], { type: 'image/jpeg' })))
    .mockImplementationOnce(cb => cb(null));
  const drawImage = vi.fn();
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage }), toBlob: encode }) });
  const image = new File(['original'], 'test.jpg', { type: 'image/jpeg' });
  const result = await prepareImage(image);
  expect(await result.text()).toBe('small');
  expect(result.name).toBe(image.name);
  expect(encode).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.9);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2560, 1920);
  await expect(prepareImage(image)).rejects.toThrow('resize_failed');
  expect(close).toHaveBeenCalledTimes(2);
});
