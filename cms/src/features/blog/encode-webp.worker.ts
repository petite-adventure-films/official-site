import createEncoder from '@jsquash/webp/codec/enc/webp_enc.js';
import wasm from '@jsquash/webp/codec/enc/webp_enc.wasm?url';
import { defaultOptions } from '@jsquash/webp/meta.js';

self.onmessage = async ({ data }: MessageEvent<{ pixels: ImageData }>) => {
  try {
    const encoder = await createEncoder({ locateFile: () => wasm });
    const { pixels } = data;
    const bytes = encoder.encode(pixels.data, pixels.width, pixels.height,
      { ...defaultOptions, quality: 80, lossless: 0, alpha_quality: 100 });
    self.postMessage(bytes);
  } catch {
    self.postMessage(null);
  }
};
