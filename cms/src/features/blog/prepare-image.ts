const maxEdge = 2560;
export function fitImage(width: number, height: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return [width, height].map(n => Math.max(1, Math.round(n * scale)));
}

// acTL must precede the first IDAT. Never flatten animated PNGs through canvas.
export function animatedPng(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  for (let offset = 8; offset + 12 <= bytes.byteLength;) {
    const type = view.getUint32(offset + 4);
    if (type === 0x6163544c) return true;
    if (type === 0x49444154) return false;
    offset += 12 + view.getUint32(offset);
  }
  throw Error('invalid_png');
}

async function encodeWebp(pixels: ImageData, lossless: boolean) {
  const worker = new Worker(new URL('./encode-webp.worker.ts', import.meta.url), { type: 'module' });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
      const fail = () => reject(Error('webp_encode_failed'));
      timeout = setTimeout(fail, 60_000);
      worker.onerror = worker.onmessageerror = fail;
      worker.onmessage = ({ data }) => data?.length ? resolve(data) : fail();
      worker.postMessage({ pixels, lossless }, [pixels.data.buffer]);
    });
  } finally {
    clearTimeout(timeout);
    worker.terminate();
  }
}

export async function prepareImage(file: File, encode = encodeWebp): Promise<File> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
  if (file.type === 'image/png' && animatedPng(await file.arrayBuffer())) return file;
  if (file.type === 'image/webp') {
    const header = new DataView(await file.slice(0, 21).arrayBuffer());
    if (header.getUint32(12) === 0x56503858 && (header.getUint8(20) & 2)) return file;
  }
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    if (file.type === 'image/webp' && Math.max(image.width, image.height) <= maxEdge) return file;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = fitImage(image.width, image.height);
    const context = canvas.getContext('2d');
    if (!context) throw Error('resize_unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const lossless = file.type === 'image/png' ||
      (file.type === 'image/webp' && pixels.data.some((v, i) => i % 4 === 3 && v !== 255));
    const bytes = await encode(pixels, lossless);
    const name = file.name.replace(/\.[^.]*$/, '').slice(0, 250) + '.webp';
    return new File([bytes], name, { type: 'image/webp' });
  } finally {
    image.close();
  }
}
