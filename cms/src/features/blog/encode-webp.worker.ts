import createEncoder from '@jsquash/webp/codec/enc/webp_enc.js';
import wasm from '@jsquash/webp/codec/enc/webp_enc.wasm?url';
import { defaultOptions } from '@jsquash/webp/meta.js';

self.onmessage = async ({ data }: MessageEvent<{ pixels: ImageData; lossless: boolean }>) => {
  try {
    const encoder = await createEncoder({ locateFile: () => wasm });
    const { pixels, lossless } = data;
    const bytes = encoder.encode(pixels.data, pixels.width, pixels.height,
      { ...defaultOptions, quality: 90, lossless: lossless ? 1 : 0 });
    self.postMessage(bytes);
  } catch {
    self.postMessage(null);
  }
};
