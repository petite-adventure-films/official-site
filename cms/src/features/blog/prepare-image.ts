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

export async function prepareImage(file: File): Promise<File> {
  if (!['image/jpeg', 'image/png'].includes(file.type)) return file;
  if (file.type === 'image/png' && animatedPng(await file.arrayBuffer())) return file;
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    if (Math.max(image.width, image.height) <= maxEdge) return file;
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = fitImage(image.width, image.height);
    const context = canvas.getContext('2d');
    if (!context) throw Error('resize_unavailable');
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, file.type, 0.9));
    if (!blob?.size || blob.type !== file.type) throw Error('resize_failed');
    return new File([blob], file.name, { type: file.type });
  } finally {
    image.close();
  }
}
