/** Liest die Auflösung (DPI) aus PNG- (pHYs) oder JPEG-Dateien (JFIF/EXIF-loses APP0). */
export function readImageDpi(bytes: ArrayBuffer, mime: string): number | null {
  const v = new DataView(bytes);
  try {
    if (mime === 'image/png') {
      let o = 8;
      while (o + 8 < v.byteLength) {
        const len = v.getUint32(o);
        const type = String.fromCharCode(v.getUint8(o + 4), v.getUint8(o + 5), v.getUint8(o + 6), v.getUint8(o + 7));
        if (type === 'pHYs' && len >= 9) {
          const ppuX = v.getUint32(o + 8);
          const unit = v.getUint8(o + 16);
          if (unit === 1 && ppuX > 0) return ppuX * 0.0254;
          return null;
        }
        if (type === 'IDAT' || type === 'IEND') return null;
        o += 12 + len;
      }
    } else if (mime === 'image/jpeg') {
      let o = 2;
      while (o + 4 < v.byteLength) {
        if (v.getUint8(o) !== 0xff) return null;
        const marker = v.getUint8(o + 1);
        const len = v.getUint16(o + 2);
        if (marker === 0xe0 && len >= 14) {
          const id = String.fromCharCode(v.getUint8(o + 4), v.getUint8(o + 5), v.getUint8(o + 6), v.getUint8(o + 7));
          if (id === 'JFIF') {
            const units = v.getUint8(o + 11);
            const xd = v.getUint16(o + 12);
            if (units === 1 && xd > 1) return xd;
            if (units === 2 && xd > 1) return xd * 2.54;
          }
          return null;
        }
        if (marker === 0xda) return null;
        o += 2 + len;
      }
    }
  } catch {
    /* defekte Datei: ignorieren */
  }
  return null;
}

/** Bildgröße in Pixeln */
export async function imageSize(bytes: ArrayBuffer, mime: string): Promise<{ w: number; h: number }> {
  const bmp = await decodeImage(bytes, mime);
  const size = { w: bmp.width, h: bmp.height };
  if ('close' in bmp) bmp.close();
  return size;
}

export async function decodeImage(bytes: ArrayBuffer, mime: string): Promise<ImageBitmap | HTMLImageElement> {
  const blob = new Blob([bytes], { type: mime });
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      /* Fallback unten */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
