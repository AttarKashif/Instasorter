/**
 * Generates a lightweight downscaled thumbnail blob (default 400px max edge, WebP/JPEG)
 * for ultra-fast grid scrolling and reduced IndexedDB/OPFS storage footprint.
 */
export async function generateDownscaledThumb(
  source: Blob,
  maxEdgePx = 400,
  quality = 0.78
): Promise<Blob | null> {
  if (typeof window === 'undefined' || !source.type.startsWith('image/')) {
    return null;
  }
  try {
    let width = 0;
    let height = 0;
    let drawable: CanvasImageSource | null = null;
    let closeBitmap: (() => void) | undefined;

    if (typeof createImageBitmap === 'function') {
      const bm = await createImageBitmap(source);
      width = bm.width;
      height = bm.height;
      drawable = bm;
      closeBitmap = () => bm.close?.();
    } else {
      const objUrl = URL.createObjectURL(source);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('decode failed'));
          el.src = objUrl;
        });
        width = img.naturalWidth || img.width;
        height = img.naturalHeight || img.height;
        drawable = img;
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }

    if (!drawable || width <= 0 || height <= 0) {
      closeBitmap?.();
      return null;
    }

    if (Math.max(width, height) <= maxEdgePx && source.size < 45_000) {
      closeBitmap?.();
      return null;
    }

    const scale = Math.min(1, maxEdgePx / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      closeBitmap?.();
      return null;
    }
    ctx.drawImage(drawable, 0, 0, targetW, targetH);
    closeBitmap?.();

    const blob = await new Promise<Blob | null>(resolve => {
      canvas.toBlob(b => resolve(b), 'image/webp', quality);
    });
    if (blob && blob.size > 0 && blob.size < source.size) return blob;

    const jpegFallback = await new Promise<Blob | null>(resolve => {
      canvas.toBlob(b => resolve(b), 'image/jpeg', quality);
    });
    return jpegFallback && jpegFallback.size < source.size ? jpegFallback : null;
  } catch {
    return null;
  }
}

/**
 * Optional client-side OCR using the browser's native TextDetector API when available.
 */
export async function extractTextWithNativeOcr(source: Blob): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const DetectorCtor = (window as unknown as { TextDetector?: new () => { detect: (img: ImageBitmap) => Promise<{ rawValue: string }[]> } }).TextDetector;
  if (!DetectorCtor || typeof createImageBitmap !== 'function') return null;
  try {
    const bm = await createImageBitmap(source);
    try {
      const detector = new DetectorCtor();
      const blocks = await detector.detect(bm);
      const text = blocks.map(b => (b.rawValue || '').trim()).filter(Boolean).join('\n').trim();
      return text || null;
    } finally {
      bm.close?.();
    }
  } catch {
    return null;
  }
}
